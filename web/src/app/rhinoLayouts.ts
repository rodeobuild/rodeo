// A Rhino file's layouts, details and named views, made Rodeo's after its model is placed (meshImport.ts).
// Each layout becomes a sheet layer of its paper size, in page order, with the layout's own lines, text and
// title block drawn on it. Each detail becomes a viewport in the detail's rectangle at the detail's scale:
// a detail looking straight down with north up is a live plan viewport of the design layers; any other
// (Front, Right, an angled or perspective view) is a hidden-line view of the model drawn into the viewport,
// as View › Create Multiple Viewports draws its views, looked at along the detail's camera. A perspective
// detail is drawn square-on along its camera's line, at the size its view has where it looks.
// The file's named views become the drawing's saved views (Named Views in the Rhino look), each opening in
// 3D through its camera.

import type { BBox, EditSession, NewShape, Pt } from "@rodeo.build/vwx";
import type { MeshFile, MeshPage } from "@rodeo.build/vwx/meshFile";
import type { MeshView } from "@rodeo.build/format";
import { attempt, setActiveLayer } from "./commands.ts";
import { firstFree, viewportClasses, viewportNamesTaken } from "./createViewport.ts";
import { nextPaint } from "./dom.ts";
import { showLoading } from "./loading.ts";
import { savedViews, type SavedCamera } from "./panels/views.ts";
import { sectionView, type CutMesh, type SectionFrame } from "@rodeo.build/geom/sectionCut";
import { addSectionViewport, sectionMeshes } from "./sectionViewport.ts";
import { store } from "./state.ts";

type V = [number, number, number];

const MM_PER_PT = 25.4 / 72;
/** how near a detail's camera must look straight down, north up, to be a plan */
const SQUARE = 1e-6;
/** how long the hidden-line details may take in all; those not drawn by then are left out and counted */
const DRAW_BUDGET_MS = 30_000;

/** What came in: the sheet layers made and the viewports on them. */
export interface PlacedLayouts {
  readonly sheets: number;
  readonly details: number;
  readonly views: number;
  /** details left out: angled ones the time ran out for, or with nothing in 3D to draw */
  readonly skipped: number;
}

/**
 * Makes the file's layouts sheet layers and its named views saved views. Called once the model is in the
 * drawing (the hidden-line details are drawn from it). The active layer stays the model's.
 */
export async function placeLayouts(model: MeshFile): Promise<PlacedLayouts> {
  const views = placeNamedViews(model.views?.named ?? []);
  const pages = model.pages ?? [];
  const session = store.session;
  if (!pages.length || !session) return { sheets: 0, details: 0, views, skipped: 0 };
  // the hidden-line details, drawn before the one undo step that adds everything
  const drawn = new Map<object, { drawing: ReturnType<typeof sectionView> & { box: BBox }; scale: number }>();
  const angled = pages.flatMap((p) => p.details.filter((d) => d.view && !isPlan(d.view)));
  if (angled.length) {
    const done = showLoading(`Drawing ${angled.length === 1 ? "a detail" : `${angled.length} details`}…`);
    try {
      await nextPaint();
      const meshes = sectionMeshes();
      const box = boxOf(meshes);
      const start = performance.now();
      for (const d of angled) {
        if (!box || !d.view || performance.now() - start > DRAW_BUDGET_MS) continue;
        const across = acrossOf(d.view, box);
        const scale = (across.x1 - across.x0) / Math.max(1e-9, d.box.x1 - d.box.x0);
        const drawing = sectionView(meshes, frameOf(d.view, box, across));
        drawn.set(d, { drawing: { ...drawing, box: across }, scale });
      }
    } finally {
      done();
    }
  }
  if (store.session !== session) return { sheets: 0, details: 0, views, skipped: 0 };
  const keep = store.activeLayerId;
  const r = attempt("Import Rhino layouts", (s) =>
    s.batch(() => {
      const taken = viewportNamesTaken(s.doc);
      let details = 0;
      for (const page of pages) {
        const sheet = sheetLayer(s, page.name, taken);
        s.setSheetPage(sheet, { width: page.width, height: page.height });
        // the page's corner at 0, 0 in Rhino; a sheet's page is centred on its origin
        const to = (p: Pt): Pt => ({ x: p.x - page.width / 2, y: p.y - page.height / 2 });
        drawPage(s, sheet, page, to);
        for (const d of page.details) {
          if (!d.view) continue;
          const box = { x0: to({ x: d.box.x0, y: 0 }).x, y0: to({ x: 0, y: d.box.y0 }).y, x1: to({ x: d.box.x1, y: 0 }).x, y1: to({ x: 0, y: d.box.y1 }).y };
          const base = d.name || "Detail";
          const vpName = taken.has(base) ? firstFree(base, taken) : base;
          taken.add(vpName);
          const id = isPlan(d.view) ? planDetail(s, sheet, d.view, box, d.box) : angledDetail(s, sheet, drawn.get(d), box, d.view);
          if (!id) continue;
          trySetName(s, id, vpName);
          details++;
        }
      }
      return details;
    }),
  );
  // the drawing opens on its model, as Rhino opens on its viewports
  if (keep && store.activeLayerId !== keep) setActiveLayer(keep);
  const all = pages.reduce((k, p) => k + p.details.length, 0);
  return { sheets: r ? pages.length : 0, details: r?.value ?? 0, views, skipped: r ? all - r.value : 0 };
}

/**
 * A new sheet layer named as the layout is, else "<name> Layout", "<name> Layout 2"…: a drawing's layers,
 * classes and objects share one set of names, and a Rhino file often names a layer as its layout ("101").
 * Its sheet title is the layout's name either way.
 */
function sheetLayer(s: EditSession, name: string, taken: Set<string>): string {
  for (let n = 1; ; n++) {
    const tryName = n === 1 ? name : n === 2 ? `${name} Layout` : `${name} Layout ${n - 1}`;
    if (taken.has(tryName)) continue;
    try {
      const id = s.createLayer(tryName, "sheet", 1);
      taken.add(tryName);
      if (tryName !== name) s.renameLayer(id, tryName, name);
      return id;
    } catch (err) {
      if (n > 50) throw err;
    }
  }
}

/** Whether a camera looks straight down with north up, as a plan viewport does. */
function isPlan(v: MeshView): boolean {
  return v.projection === "parallel" && v.direction[2] < -1 + SQUARE && Math.abs(v.up[1] - 1) < 1e-4;
}

/** A detail looking straight down: a live plan viewport of the design layers, centred where the detail looks, at its scale. */
function planDetail(s: EditSession, sheet: string, v: MeshView, box: BBox, paper: { x0: number; x1: number }): string | null {
  const f = v.frustum;
  const scale = (f.right - f.left) / Math.max(1e-9, paper.x1 - paper.x0);
  if (!(scale > 0) || !Number.isFinite(scale)) return null;
  const at = { x: v.location[0] + ((f.left + f.right) / 2) * v.right[0] + ((f.bottom + f.top) / 2) * v.up[0], y: v.location[1] + ((f.left + f.right) / 2) * v.right[1] + ((f.bottom + f.top) / 2) * v.up[1] };
  const layers = s.doc
    .layers()
    .filter((l) => l.kind === "design")
    .map((l) => ({ id: l.id, visibility: "visible" as const }));
  return s.createViewport(sheet, { scale: tidy(scale), box, at, layers, classes: viewportClasses(s.doc), classIndex: store.activeClassIndex });
}

/** A detail at any other angle: its hidden-line drawing in a viewport set exactly to the detail's rectangle. */
function angledDetail(s: EditSession, sheet: string, made: { drawing: ReturnType<typeof sectionView> & { box: BBox }; scale: number } | undefined, box: BBox, v: MeshView): string | null {
  if (!made || !(made.scale > 0)) return null;
  const mid = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  const look = v.target ?? v.location;
  const id = addSectionViewport(s, sheet, { drawing: made.drawing, scale: tidy(made.scale), mid, at: { x: look[0], y: look[1] }, name: "", label: null, outside: true });
  s.setViewportBox(id, box);
  return id;
}

/** A scale with no more digits than a drawing scale needs (1:10 rather than 1:9.99999). */
function tidy(scale: number): number {
  const digits = Math.max(0, 4 - Math.ceil(Math.log10(scale)));
  return Number(scale.toFixed(digits));
}

/** The page's own objects (title block, notes, borders) on its sheet layer, each on its layer's class in its colour. */
function drawPage(s: EditSession, sheet: string, page: MeshPage, to: (p: Pt) => Pt): void {
  if (!page.shapes.length) return;
  const classes = new Map(s.doc.classes().map((c) => [c.name.toLowerCase(), c.index]));
  const css = [...new Set(page.shapes.flatMap((x) => (x.color ? [hex(x.color)] : [])))];
  const colours = css.length ? s.addColors(css) : [];
  const shapes: NewShape[] = [];
  const attrs: ({ penFore: number } | undefined)[] = [];
  const classIndex: number[] = [];
  for (const x of page.shapes) {
    const shape = x.points !== undefined && x.shape.kind === "text" ? { ...x.shape, height: x.points * MM_PER_PT } : x.shape;
    shapes.push(moved(shape, to));
    attrs.push(x.color ? { penFore: colours[css.indexOf(hex(x.color))] } : undefined);
    classIndex.push((x.tag ? classes.get(x.tag.toLowerCase()) : undefined) ?? store.activeClassIndex);
  }
  // one add per class, as an add puts all it adds on one class
  for (const cls of new Set(classIndex)) {
    const pick = classIndex.flatMap((c, i) => (c === cls ? [i] : []));
    addEach(s, sheet, pick.map((i) => shapes[i]), pick.map((i) => attrs[i]), cls);
  }
}

/** Adds shapes, leaving out any the drawing refuses (a line of no length) rather than all of them. */
function addEach(s: EditSession, layer: string, shapes: readonly NewShape[], attrs: readonly ({ penFore: number } | undefined)[], cls: number): void {
  if (!shapes.length) return;
  try {
    s.addObjects(layer, shapes, cls, attrs);
  } catch {
    if (shapes.length === 1) return;
    const half = shapes.length >> 1;
    addEach(s, layer, shapes.slice(0, half), attrs.slice(0, half), cls);
    addEach(s, layer, shapes.slice(half), attrs.slice(half), cls);
  }
}

/** A shape moved by `to`. */
function moved(shape: NewShape, to: (p: Pt) => Pt): NewShape {
  switch (shape.kind) {
    case "line":
      return { ...shape, a: to(shape.a), b: to(shape.b) };
    case "rect":
    case "roundrect":
    case "image": {
      const a = to({ x: shape.x0, y: shape.y0 });
      const b = to({ x: shape.x1, y: shape.y1 });
      return { ...shape, x0: a.x, y0: a.y, x1: b.x, y1: b.y };
    }
    case "polygon":
    case "polyline":
      return { ...shape, points: shape.points.map(to) };
    case "arc":
      return { ...shape, center: to(shape.center) };
    case "text":
    case "locus":
    case "light":
      return { ...shape, at: to(shape.at) };
  }
}

function hex(c: { r: number; g: number; b: number }): string {
  return "#" + [c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
}

function trySetName(s: EditSession, id: string, name: string): void {
  try {
    s.setObjectName(id, name);
  } catch {
    // taken after all: it keeps no name
  }
}

/** The model's box, from the meshes the details are drawn from. */
function boxOf(meshes: readonly CutMesh[]): { lo: V; hi: V } | null {
  const lo: V = [Infinity, Infinity, Infinity];
  const hi: V = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes)
    for (let i = 0; i + 2 < m.triangles.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], m.triangles[i + k]);
        hi[k] = Math.max(hi[k], m.triangles[i + k]);
      }
  return lo[0] <= hi[0] ? { lo, hi } : null;
}

/**
 * What a detail shows, across and up its camera's axis: a parallel view's frustum, a perspective view's
 * frustum grown to where it looks (its target, else the model's middle).
 */
function acrossOf(v: MeshView, box: { lo: V; hi: V }): BBox {
  const f = v.frustum;
  if (v.projection === "parallel") return { x0: f.left, y0: f.bottom, x1: f.right, y1: f.top };
  const mid = v.target ?? ([0, 1, 2].map((k) => (box.lo[k] + box.hi[k]) / 2) as V);
  const far = (mid[0] - v.location[0]) * v.direction[0] + (mid[1] - v.location[1]) * v.direction[1] + (mid[2] - v.location[2]) * v.direction[2];
  const grow = Math.max(far, f.near) / Math.max(1e-9, f.near);
  return { x0: f.left * grow, y0: f.bottom * grow, x1: f.right * grow, y1: f.top * grow };
}

/** The frame a detail is drawn in: its camera's axes, set back behind the whole model, clipped to what it shows. */
function frameOf(v: MeshView, box: { lo: V; hi: V }, across: BBox): SectionFrame {
  const toward = v.direction;
  let back = 0;
  for (const x of [box.lo[0], box.hi[0]])
    for (const y of [box.lo[1], box.hi[1]])
      for (const z of [box.lo[2], box.hi[2]]) back = Math.max(back, -((x - v.location[0]) * toward[0] + (y - v.location[1]) * toward[1] + (z - v.location[2]) * toward[2]));
  back += 1;
  const origin: V = [v.location[0] - toward[0] * back, v.location[1] - toward[1] * back, v.location[2] - toward[2] * back];
  return { origin, right: [...v.right], up: [...v.up], toward: [...toward], depth: Infinity, across };
}

/** The file's named views as the drawing's saved views, each opening in 3D through its camera; a name it has already is left. A DXF's VIEW table comes in here too (dxfImport.ts). */
export function placeNamedViews(named: readonly MeshView[]): number {
  const sv = savedViews();
  if (!sv || !named.length) return 0;
  const have = new Set(sv.names());
  let n = 0;
  for (const v of named) {
    if (!v.name || have.has(v.name)) continue;
    sv.addCamera(v.name, cameraOf(v), v.classes);
    have.add(v.name);
    n++;
  }
  return n;
}

/** A file's camera as the 3D view keeps one. */
function cameraOf(v: MeshView): SavedCamera {
  const f = v.frustum;
  const high = f.top - f.bottom;
  const wide = f.right - f.left;
  const reach = v.target ? Math.hypot(v.target[0] - v.location[0], v.target[1] - v.location[1], v.target[2] - v.location[2]) : Math.max(f.near * 10, 1000);
  const target: [number, number, number] = v.target ? [...v.target] : [v.location[0] + v.direction[0] * reach, v.location[1] + v.direction[1] * reach, v.location[2] + v.direction[2] * reach];
  return {
    position: [...v.location],
    target,
    fov: v.projection === "perspective" ? (2 * Math.atan(high / 2 / Math.max(1e-9, f.near)) * 180) / Math.PI : 50,
    half: v.projection === "parallel" ? high / 2 : (reach * high) / 2 / Math.max(1e-9, f.near),
    projection: v.projection === "perspective" ? "perspective" : "orthogonal",
    aspect: high > 0 ? wide / high : 1.5,
  };
}
