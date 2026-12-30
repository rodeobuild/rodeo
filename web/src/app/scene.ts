// Document-derived caches: layer and class lists, per-layer object indexes,
// top-level containers, shape geometry and decoded images. Everything derived
// from the document is dropped on each change event and rebuilt lazily, except
// what is derived from one layer's objects: the document hands back the same
// list for a layer an edit left alone, and that keeps them.
// Geometry and bitmaps are keyed by object id but validated by Shape identity,
// so a stale entry can never be drawn after the core replaces a shape.

import type {
  BBox,
  ChangeEvent,
  ClassInfo,
  GradientStop,
  HatchFill,
  LayerInfo,
  ObjectInfo,
  PlacedCloud,
  Shape,
  StyleOverride,
  TileFill,
  ViewportView,
  Visibility,
  VwxDocument,
} from "@rodeo.build/vwx";
import { imageBytes, planLinesBox, withContainers } from "@rodeo.build/vwx";
import { unionBBox } from "@rodeo.build/geom/geom";
import { composesByPage, pageFactor, scaledBox } from "./pageCompose.ts";
import { dropHeldLayer, newHeldKey, packShownBoxes, watchHeldLayer, PICK_CLIP, PICK_GEOM, PICK_LIGHT, PICK_SHAPE, PICK_PLAN_LINES } from "@rodeo.build/geom/boundsIndex";
import { graysOthers, snapsToOthers, store } from "./state.ts";
import { viewedLayers } from "./viewportDesign.ts";
import { modelLayersOnSheet } from "./openLayer.ts";
import { hiddenObjects } from "./hiddenObjects.ts";
import { lockedObjects } from "./lockedObjects.ts";
import { buildGeom, type Geom } from "./shapePaths.ts";
import { holesOf, isHoleOf } from "@rodeo.build/vwx/holes";
import { activeColouring, designLayerStyles } from "./space/colour.ts";
import { planCloudOf, type PlanCloud } from "./planClouds.ts";
import { PagePictures } from "./placedPages.ts";
import { FARTHEST } from "./view.ts";

/** Vectorworks' object types: a wall, and the plug-in objects and symbols set in one */
const WALL_TYPE = 68;
const PLUGIN_TYPE = 86;
const SYMBOL_TYPE = 15;

export interface LayerIndex {
  /** every object of the layer in draw order (groups expanded, containers included) */
  readonly objects: readonly ObjectInfo[];
  /** direct children of each container, restricted to this layer */
  readonly children: ReadonlyMap<string, readonly ObjectInfo[]>;
}

/** The flags and boxes a click is tested by (see Scene.pickBounds). */
export interface PickBounds {
  /** eight numbers an object: its clip box, then its geometry box */
  readonly boxes: Float64Array;
  /** the kind bits (PICK_*) of each object */
  readonly flags: Float64Array;
  /** the key the module keeps these arrays under (boundsIndex's held layers); dropped when the bounds are rebuilt or go */
  readonly key: number;
}

export interface CullIndex {
  /** drawable objects of the layer that have bounds, in draw order */
  readonly objects: readonly ObjectInfo[];
  /** their bounds, four numbers per object: x0, y0, x1, y1 (world mm) */
  readonly boxes: Float64Array;
  /** the key the module keeps these boxes under (boundsIndex's held layers); dropped when the index is rebuilt or goes */
  readonly key: number;
}

export interface TopEntry {
  readonly id: string;
  /** bounds of the object and everything inside it */
  readonly bbox: BBox | null;
  /** can be selected now: its class is pickable (a live read, see topLevelEntries) */
  readonly visible: boolean;
}

/**
 * A TopEntry whose `visible` is read when asked: class options (and hiding) change what can be
 * picked without the cached list being made again. A class with a getter, and one `pickable`
 * shared by a list's entries, so a layer of 100,000 objects doesn't hold a function for each.
 */
class LiveEntry implements TopEntry {
  constructor(
    readonly id: string,
    readonly bbox: BBox | null,
    private readonly obj: ObjectInfo,
    private readonly pickable: (obj: ObjectInfo) => boolean,
  ) {}

  get visible(): boolean {
    return this.pickable(this.obj);
  }
}

/** An object of a selection drawn by plan lines (a mesh, a solid), not a shape. */
export interface PlanSelected {
  readonly obj: ObjectInfo;
  readonly lines: Float64Array;
  /** its lines' bounds, where they are drawn */
  readonly box: BBox;
  /** the top-level id it belongs to */
  readonly top: string;
}

export interface Selected {
  /** a drawable object (shape != null) */
  readonly obj: ObjectInfo;
  /** the top-level id it belongs to */
  readonly top: string;
}

/** The longest side a picture fill's bitmap is decoded to: a tile on screen is seldom more pixels than this. */
const PICTURE_MAX_PX = 2048;

interface ImageEntry {
  readonly source: Shape;
  bitmap: ImageBitmap | null;
}

/** What a fill resource holds: a fill pattern selects one resource, which holds one of these kinds. */
interface FillResource {
  readonly hatch?: HatchFill;
  readonly tile?: TileFill;
  readonly gradient?: readonly GradientStop[];
}

const DEFAULT_PEN = "#1d1d1f";
const GHOST_OPACITY = 0.3;
const MM_PER_INCH = 25.4;

/**
 * Ids containing "/" are geometry expanded from a symbol instance. They are
 * read-only and belong to their parent, so they are never edited or selected
 * directly; scene.topOf() maps them to the instance.
 */
export function isDerivedId(id: string): boolean {
  return id.includes("/");
}

/**
 * Where list `b` differs from list `a`, by identity: a[start] up to a[endA] became b[start] up to
 * b[endB], and the objects before and after are the same ones.
 */
export function listChange<T>(a: readonly T[], b: readonly T[]): { start: number; endA: number; endB: number } {
  const n = Math.min(a.length, b.length);
  let start = 0;
  while (start < n && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  return { start, endA, endB };
}

export class Scene {
  private doc: VwxDocument | null = null;
  /** the drawing's point-cloud objects by id, as plan reads them, for the list pointClouds gave */
  private planClouds: { from: readonly PlacedCloud[]; by: Map<string, PlanCloud> } | null = null;
  private layerList: readonly LayerInfo[] | null = null;
  private classList: readonly ClassInfo[] | null = null;
  private classVis = new Map<number, Visibility>();
  /** by layer id, while the layer's objects are the ones they were made from */
  private readonly indexes = new Map<string, LayerIndex>();
  private readonly culls = new Map<string, { readonly from: readonly ObjectInfo[]; readonly cull: CullIndex }>();
  private readonly picks = new Map<string, { readonly from: readonly ObjectInfo[]; readonly bounds: PickBounds }>();
  private readonly tops = new Map<string, string>();
  private readonly topEntryCache = new Map<string, { readonly from: readonly ObjectInfo[]; readonly entries: readonly TopEntry[] }>();
  private readonly geoms = new Map<string, Geom>();
  /** fill outlines of polylines with holes, by the polyline's id (see holedFill) */
  private readonly holeFills = new Map<string, { readonly children: readonly ObjectInfo[]; readonly geom: Geom; readonly path: Path2D | null }>();
  /** world-unit dash arrays keyed by "style@layerScale"; null = draw solid */
  private readonly dashes = new Map<string, readonly number[] | null>();
  private readonly images = new Map<string, ImageEntry>();
  /** the pictures of the placed PDF pages it shows */
  readonly pagePictures = new PagePictures(() => void this.rev++);
  /** picture fills' decoded images, by name index (picture), released with the images */
  private readonly pictures = new Map<number, { bitmap: ImageBitmap | null }>();
  /** a design layer's Colour Spaces styles, kept while the document and the colouring are the ones they were made from */
  private readonly designStyles = new Map<string, { readonly active: unknown; readonly styles: ReadonlyMap<string, StyleOverride> | null }>();
  /** fill resources (hatches, tiles, gradients) by name index, read when first drawn */
  private fills: Map<number, FillResource> | null = null;
  private rev = 0;

  get document(): VwxDocument | null {
    return this.doc;
  }

  /** Counts the changes to what is drawn: the document, its derived indexes and its decoded images. */
  get revision(): number {
    return this.rev;
  }

  setDocument(doc: VwxDocument | null): void {
    this.doc = doc;
    this.fills = null;
    this.geoms.clear();
    this.holeFills.clear();
    this.releaseImages();
    this.clearDerived();
    this.indexes.clear();
    for (const c of this.culls.values()) dropHeldLayer(c.cull.key);
    this.culls.clear();
    for (const p of this.picks.values()) dropHeldLayer(p.bounds.key);
    this.picks.clear();
    this.topEntryCache.clear();
  }

  invalidate(e: ChangeEvent): void {
    this.clearDerived();
    if (e.kind !== "objects") this.forgetLayers();
    if (e.kind === "all" || (e.kind === "objects" && e.ids.length === 0)) {
      this.geoms.clear();
      this.releaseImages();
      // a hatch, tile or gradient may have changed
      if (e.kind === "all") this.fills = null;
    } else if (e.kind === "objects") {
      for (const id of e.ids) {
        this.geoms.delete(id);
        this.dropImage(id);
      }
    }
  }

  private clearDerived(): void {
    this.rev++;
    // counts live in LayerInfo/ClassInfo, so these refresh on every change
    this.layerList = null;
    this.classList = null;
    this.classVis.clear();
    this.tops.clear();
    this.dashes.clear();
    this.designStyles.clear();
  }

  /** Drops what was kept for layers the document no longer has. */
  private forgetLayers(): void {
    // the ids alone: layers() would build the object index for its counts, and nothing here reads an object
    const ids = new Set(this.doc ? (this.doc.layerIds ? this.doc.layerIds() : this.doc.layers().map((l) => l.id)) : []);
    const open = store.symbolEdit?.layer.id;
    const gone = (key: string): boolean => !ids.has(key.split("|")[0]) && key.split("|")[0] !== open;
    for (const key of [...this.culls.keys()]) {
      const c = this.culls.get(key);
      if (gone(key) && c) {
        dropHeldLayer(c.cull.key);
        this.culls.delete(key);
      }
    }
    for (const key of [...this.picks.keys()]) {
      const p = this.picks.get(key);
      if (gone(key) && p) {
        dropHeldLayer(p.bounds.key);
        this.picks.delete(key);
      }
    }
    for (const map of [this.indexes, this.topEntryCache]) for (const key of [...map.keys()]) if (gone(key)) map.delete(key);
  }

  layers(): readonly LayerInfo[] {
    if (!this.doc) return [];
    this.layerList ??= this.doc.layers();
    // while a viewport's design layer is edited, the layers show as the viewport shows them (viewportDesign.ts)
    const over = store.viewportDesign?.layers;
    return over ? viewedLayers(this.layerList, over) : this.layerList;
  }

  layer(id: string): LayerInfo | undefined {
    const open = store.symbolEdit?.layer;
    if (open?.id === id) return open;
    return this.layers().find((l) => l.id === id);
  }

  classes(): readonly ClassInfo[] {
    if (!this.doc) return [];
    if (!this.classList) {
      this.classList = this.doc.classes();
      this.classVis = new Map(this.classList.map((c): [number, Visibility] => [c.index, c.visibility]));
    }
    return this.classList;
  }

  /** A class's own visibility as stored in the document. */
  ownClassVisibility(index: number): Visibility {
    // a class a viewport sets is drawn as that viewport shows it, while its design layer is edited
    const viewed = store.viewportDesign?.classes.get(index);
    if (viewed !== undefined) return viewed;
    this.classes();
    return this.classVis.get(index) ?? "visible";
  }

  /**
   * How a class is drawn right now. A class hidden on its own stays hidden. The
   * class options then hide (active-only) or gray (the gray ones) every class but
   * the active one. Reads store state each time, so no cache needs clearing.
   */
  classVisibility(index: number): Visibility {
    const own = this.ownClassVisibility(index);
    if (own === "hidden" || index === store.activeClassIndex) return own;
    if (store.classMode === "active-only") return "hidden";
    if (graysOthers(store.classMode)) return "grayed";
    return own;
  }

  isClassVisible(index: number): boolean {
    return this.classVisibility(index) !== "hidden";
  }

  /** Whether View > Hide Selected Objects (or Object Visibility) hid the object, or a container it is in. */
  isHidden(obj: ObjectInfo): boolean {
    return this.within(obj, hiddenObjects());
  }

  /** Whether View > Lock Selection locked the object, or a container it is in. Locked objects still draw, but can't be picked. */
  isLocked(obj: ObjectInfo): boolean {
    return this.within(obj, lockedObjects());
  }

  /** How an object is drawn: as its class is, unless a container's class hides or grays it, or it is hidden. */
  objectVisibility(obj: ObjectInfo): Visibility {
    if (this.isHidden(obj)) return "hidden";
    return withContainers(this.classVisibility(obj.classIndex), obj, (i) => this.ownClassVisibility(i));
  }

  isObjectVisible(obj: ObjectInfo): boolean {
    return this.objectVisibility(obj) !== "hidden";
  }

  /** Whether the pointer snaps to an object: it is drawn, and in the active class or the class options snap to others. */
  isObjectSnappable(obj: ObjectInfo): boolean {
    return this.isObjectVisible(obj) && (obj.classIndex === store.activeClassIndex || snapsToOthers(store.classMode));
  }

  color(index: number): string {
    return this.doc ? this.doc.color(index) : DEFAULT_PEN;
  }

  /** The name of the font a text names (Shape.fontIndex); undefined when the document does not list it. */
  fontName(index: number | undefined): string | undefined {
    return index === undefined ? undefined : this.doc?.fonts()[index];
  }

  /** The colour a picture fill paints as (a negative fill pattern names the picture), or null when the file has no such picture. */
  pictureColour(fillPattern: number): string | null {
    return fillPattern < 0 && this.doc ? this.doc.pictureFill(-fillPattern) : null;
  }

  /** The fill resource a fill pattern selects (negative: -name index), or null for other patterns. */
  private fill(fillPattern: number): FillResource | null {
    if (fillPattern >= 0 || !this.doc) return null;
    if (!this.fills) {
      this.fills = new Map();
      for (const r of this.doc.resources()) {
        if (r.hatch || r.tile || r.gradient) {
          this.fills.set(r.index, { hatch: r.hatch, tile: r.tile, gradient: r.gradient });
        }
      }
    }
    return this.fills.get(-fillPattern) ?? null;
  }

  /** Plan viewports on a sheet layer, or design-layer viewports on a design layer, which draw layers live. */
  viewports(layerId: string): readonly ViewportView[] {
    return this.doc ? this.doc.viewports(layerId) : [];
  }

  /** How data visualisations redraw a sheet's cached viewport drawings, by object id. */
  viewportStyles(layerId: string): ReadonlyMap<string, StyleOverride> | null {
    return this.doc ? this.doc.viewportStyles(layerId) : null;
  }

  /** How the Colour Spaces view setting colours a design layer's objects, or null when it is off. */
  designLayerStyles(layerId: string): ReadonlyMap<string, StyleOverride> | null {
    if (!this.doc) return null;
    const active = activeColouring(this.doc);
    const hit = this.designStyles.get(layerId);
    if (hit && hit.active === active) return hit.styles;
    const styles = designLayerStyles(this.doc, layerId);
    this.designStyles.set(layerId, { active, styles });
    return styles;
  }

  /** The hatch a fill pattern selects (negative: -name index), or null when it is not a hatch. */
  hatch(fillPattern: number): HatchFill | null {
    return this.fill(fillPattern)?.hatch ?? null;
  }

  /** The motif and repeat of the tile a fill pattern selects, or null when it is not a tile. */
  tile(fillPattern: number): TileFill | null {
    return this.fill(fillPattern)?.tile ?? null;
  }

  /** Colour stops of the gradient a fill pattern selects, or null when it is not a gradient. */
  gradient(fillPattern: number): readonly GradientStop[] | null {
    return this.fill(fillPattern)?.gradient ?? null;
  }

  /**
   * Dash pattern for a line style in world units (mm) on a layer drawn at
   * 1:`layerScale`; null for solid lines and unknown styles. Line types store
   * their dashes in paper inches.
   */
  dashPattern(lineStyle: number, layerScale: number): readonly number[] | null {
    if (lineStyle >= 0 || !this.doc) return null;
    const key = `${lineStyle}@${layerScale}`;
    let d = this.dashes.get(key);
    if (d === undefined) {
      const lt = this.doc.lineTypes().find((t) => t.style === lineStyle);
      d = lt && lt.dashes.length > 0 ? lt.dashes.map((v) => v * MM_PER_INCH * layerScale) : null;
      this.dashes.set(key, d);
    }
    return d;
  }

  /**
   * Layers drawn on the canvas, in layers() order. Layer options "active-only"
   * draws just the active layer. Otherwise a sheet layer (or a symbol being edited) is
   * drawn alone, and a design layer draws every design layer that is not hidden, plus
   * the active one.
   */
  drawnLayers(activeId: string | null): LayerInfo[] {
    const active = activeId ? this.layer(activeId) : undefined;
    if (!active) return [];
    // a symbol being edited is drawn alone
    if (active === store.symbolEdit?.layer || active.kind === "sheet" || store.layerMode === "active-only") return [active];
    return this.layers().filter(
      (l) => l.kind === "design" && (l.id === active.id || l.visibility !== "hidden"),
    );
  }

  /**
   * The design layers the 3D view shows and the 3D exports write: those the plan shows, or on a sheet every
   * visible one, or, where the file keeps them all hidden (one saved on a sheet), those openLayer.ts picks.
   */
  modelLayers(activeId: string | null): Set<string> {
    const drawn = this.drawnLayers(activeId).filter((l) => l.kind === "design");
    if (drawn.length) return new Set(drawn.map((l) => l.id));
    const doc = this.doc;
    if (!doc || !activeId) return new Set();
    return modelLayersOnSheet(
      this.layers(),
      () => doc.viewportIds(activeId).flatMap((id) => doc.viewport(id) ?? []),
      () => new Set([...doc.model3d(), ...doc.pointClouds()].map((m) => m.layerId)),
    );
  }

  /**
   * Opacity a drawn layer is rendered with. The gray layer options ghost
   * every layer but the active one; otherwise grayed layers that are not active
   * are ghosted.
   */
  layerOpacity(layer: LayerInfo, activeId: string | null): number {
    if (layer.id === activeId) return 1;
    if (graysOthers(store.layerMode)) return GHOST_OPACITY;
    return layer.visibility === "grayed" ? GHOST_OPACITY : 1;
  }

  /** The design layers drawn ghosted (layerOpacity), for the 3D view's lines. */
  grayedLayers(activeId: string | null): Set<string> {
    // on a sheet the layers' own visibility counts: none of them is the active one
    const sheet = this.layers().some((l) => l.id === activeId && l.kind === "sheet");
    return new Set(this.layers().flatMap((l) => (l.kind === "design" && (sheet ? l.visibility === "grayed" : this.layerOpacity(l, activeId) < 1) ? [l.id] : [])));
  }

  /**
   * Layers a click can select objects on: the active layer first, then the
   * other drawn, visible layers from the top of the stack down. Only the
   * "modify-others" layer option makes the other layers selectable.
   */
  pickableLayers(activeId: string | null): string[] {
    if (!activeId) return [];
    if (store.layerMode !== "modify-others") return [activeId];
    // a layer laid out at another scale by page is for reference only: it is not picked
    const others = this.drawnLayers(activeId)
      .filter((l) => l.id !== activeId && l.visibility === "visible" && this.pageFactor(l, activeId) === 1)
      .map((l) => l.id)
      .reverse();
    return [activeId, ...others];
  }

  /**
   * How a design layer is drawn while `activeId` is the reference: its page factor (see pageCompose.ts),
   * 1 unless the drawing is laid out by page and the layer is at another scale than the active one.
   */
  pageFactor(layer: LayerInfo, activeId: string | null): number {
    if (layer.kind !== "design" || !composesByPage(this.doc)) return 1;
    const active = activeId ? this.layer(activeId) : undefined;
    if (!active || active.kind !== "design") return 1;
    return pageFactor(active.scale, layer.scale);
  }

  /** Layers whose objects the cursor snaps to: the drawn ones under the layer options with Snap in them, else the active one. */
  snappableLayers(activeId: string | null): LayerInfo[] {
    if (snapsToOthers(store.layerMode)) return this.drawnLayers(activeId).filter((l) => this.pageFactor(l, activeId) === 1);
    const active = activeId ? this.layer(activeId) : undefined;
    return active ? [active] : [];
  }

  /**
   * Whether objects of a class can be selected: the class is drawn, and either
   * the class options allow editing other classes or this is the active class.
   */
  isClassPickable(index: number): boolean {
    if (!this.isClassVisible(index)) return false;
    return store.classMode === "modify-others" || index === store.activeClassIndex;
  }

  /** The bounds of what one layer draws (its shown objects and its viewports), or null when it draws nothing. */
  layerBounds(layerId: string): BBox | null {
    let box: BBox | null = null;
    for (const obj of this.index(layerId).objects) {
      // a mesh draws in plan as its plan lines, a point cloud as its points
      if ((!obj.shape && !obj.planLines && !this.cloudOf(obj)) || !this.isObjectVisible(obj)) continue;
      box = unionBBox(box, this.shownBox(obj));
    }
    // what viewports draw: a plan viewport its crop on the sheet (a sheet may hold nothing else), a design-layer one the box round its drawing
    for (const vp of this.viewports(layerId)) box = unionBBox(box, vp.clip);
    return box;
  }

  /**
   * Whether anything is drawn: drawnBounds(activeId) is not null, found by stopping at the first thing drawn rather than
   * reading the bounds of every object (the empty chat's suggestions ask this on every change, and a big import's
   * meshes' plan lines were all read for it).
   */
  anythingDrawn(activeId: string | null): boolean {
    for (const layer of this.drawnLayers(activeId)) {
      if (this.layerHasBounds(layer.id)) return true;
    }
    const open = store.symbolEdit;
    return !!(open?.viewport && open.layer.id === activeId && this.doc?.viewport(open.viewport));
  }

  /** Whether layerBounds(layerId) is not null, found the same way as anythingDrawn. */
  private layerHasBounds(layerId: string): boolean {
    for (const obj of this.index(layerId).objects) {
      if ((!obj.shape && !obj.planLines && !this.cloudOf(obj)) || !this.isObjectVisible(obj)) continue;
      if (this.shownBox(obj)) return true;
    }
    return this.viewports(layerId).some((vp) => !!vp.clip);
  }

  /** Union of the bounds of everything drawn, or null when nothing is drawn. */
  drawnBounds(activeId: string | null): BBox | null {
    let box: BBox | null = null;
    for (const layer of this.drawnLayers(activeId)) {
      const b = this.layerBounds(layer.id);
      // a layer laid out by page is drawn at its page factor, so its bounds are scaled by it too
      const k = this.pageFactor(layer, activeId);
      box = unionBBox(box, b && k !== 1 ? scaledBox(b, k) : b);
    }
    // a viewport's annotations being edited are drawn over its box, at its scale
    const open = store.symbolEdit;
    const vp = open?.viewport && open.layer.id === activeId ? this.doc?.viewport(open.viewport) : null;
    if (vp && open) {
      const k = open.layer.scale;
      box = unionBBox(box, { x0: vp.box.x0 * k, y0: vp.box.y0 * k, x1: vp.box.x1 * k, y1: vp.box.y1 * k });
    }
    return box;
  }

  /**
   * The bounds of what is drawn with a few stray objects far off left out (a drawing from another program often
   * keeps some: a fill and its texts a kilometre from the building). The bulk is the box of the middle 98% of the
   * drawn objects' centres, across and up; every object within the bulk's own size of it is kept, and the objects
   * past that are `left` (of `total`). Null when nothing is drawn, or when a layer is drawn at another page factor.
   */
  mainBounds(activeId: string | null): { box: BBox; left: number; total: number } | null {
    const boxes: BBox[] = [];
    for (const layer of this.drawnLayers(activeId)) {
      if (this.pageFactor(layer, activeId) !== 1) return null;
      for (const obj of this.index(layer.id).objects) {
        if ((!obj.shape && !obj.planLines) || !this.isObjectVisible(obj)) continue;
        const b = this.shownBox(obj);
        if (b) boxes.push(b);
      }
      for (const vp of this.viewports(layer.id)) if (vp.clip) boxes.push(vp.clip);
    }
    if (!boxes.length) return null;
    const xs = boxes.map((b) => (b.x0 + b.x1) / 2).sort((a, b) => a - b);
    const ys = boxes.map((b) => (b.y0 + b.y1) / 2).sort((a, b) => a - b);
    const lo = Math.floor(0.01 * boxes.length);
    const hi = Math.ceil(0.99 * boxes.length) - 1;
    const side = Math.max(xs[hi]! - xs[lo]!, ys[hi]! - ys[lo]!);
    const reach = { x0: xs[lo]! - side, y0: ys[lo]! - side, x1: xs[hi]! + side, y1: ys[hi]! + side };
    let box: BBox | null = null;
    let left = 0;
    for (const b of boxes) {
      const cx = (b.x0 + b.x1) / 2;
      const cy = (b.y0 + b.y1) / 2;
      if (cx < reach.x0 || cx > reach.x1 || cy < reach.y0 || cy > reach.y1) left++;
      else box = unionBBox(box, b);
    }
    return box ? { box, left, total: boxes.length } : null;
  }

  /**
   * The bounds of the drawn layers that lie near the active layer's own bounds, as a drawing laid out by
   * page shows them: a layer whose centre is further than `reach` from the active layer's box (stray
   * geometry, far off) is left out. Null when the active layer draws nothing.
   */
  nearBounds(activeId: string, reach: number): BBox | null {
    const own = this.layerBounds(activeId);
    if (!own) return null;
    const cx = (own.x0 + own.x1) / 2;
    const cy = (own.y0 + own.y1) / 2;
    let box: BBox | null = null;
    for (const layer of this.drawnLayers(activeId)) {
      const b0 = this.layerBounds(layer.id);
      if (!b0) continue;
      const k = this.pageFactor(layer, activeId);
      const b = k !== 1 ? scaledBox(b0, k) : b0;
      const lx = (b.x0 + b.x1) / 2;
      const ly = (b.y0 + b.y1) / 2;
      if (Math.abs(lx - cx) > reach || Math.abs(ly - cy) > reach) continue;
      box = unionBBox(box, b);
    }
    return box;
  }

  index(layerId: string): LayerIndex {
    const objects = this.doc ? this.doc.objects(layerId) : [];
    const cached = this.indexes.get(layerId);
    if (cached?.objects === objects) return cached;
    const children = new Map<string, ObjectInfo[]>();
    for (const o of objects) {
      if (o.parentId === null) continue;
      const list = children.get(o.parentId);
      if (list) list.push(o);
      else children.set(o.parentId, [o]);
    }
    const idx: LayerIndex = { objects, children };
    this.indexes.set(layerId, idx);
    return idx;
  }

  /**
   * Drawable objects of a layer with their bounds packed into one array, so the
   * renderer can reject off-screen objects without a call per object. The bounds
   * come from the geometry cache; the index is kept while the layer's objects are the same.
   */
  cullIndex(layerId: string): CullIndex {
    const all = this.index(layerId).objects;
    const cached = this.culls.get(layerId);
    if (cached?.from === all) return cached.cull;
    const n = all.length;
    const has = new Float64Array(n);
    const boxes = new Float64Array(n * 4);
    const clipOn = new Float64Array(n);
    const clips = new Float64Array(n * 4);
    for (let i = 0; i < n; i++) {
      const obj = all[i];
      const k = 4 * i;
      const b = this.rawBox(obj);
      if (b) {
        has[i] = 1;
        boxes[k] = b.x0;
        boxes[k + 1] = b.y0;
        boxes[k + 2] = b.x1;
        boxes[k + 3] = b.y1;
      }
      const c = obj.clip;
      if (c) {
        clipOn[i] = 1;
        clips[k] = c.x0;
        clips[k + 1] = c.y0;
        clips[k + 2] = c.x1;
        clips[k + 3] = c.y1;
      }
    }
    const packed = packShownBoxes(has, boxes, clipOn, clips);
    const objects: ObjectInfo[] = [];
    for (let j = 0; j < packed.kept.length; j++) objects.push(all[packed.kept[j]]);
    const out: CullIndex = { objects, boxes: packed.boxes, key: newHeldKey() };
    watchHeldLayer(out, out.key);
    const prev = this.culls.get(layerId);
    if (prev) dropHeldLayer(prev.cull.key);
    this.culls.set(layerId, { from: all, cull: out });
    return out;
  }

  /**
   * The flags and boxes a click is tested by (boundsIndex.pickMask), one per object of the layer: the clip and the
   * geometry box with what kind of object it is. Packed once per object list, as cullIndex is.
   */
  pickBounds(layerId: string): PickBounds {
    const all = this.index(layerId).objects;
    const cached = this.picks.get(layerId);
    if (cached?.from === all) return cached.bounds;
    const n = all.length;
    const boxes = new Float64Array(n * 8);
    const flags = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const obj = all[i];
      const k = 8 * i;
      let f = 0;
      if (obj.shape) {
        const geom = this.geometry(obj);
        if (geom) {
          f = PICK_SHAPE;
          const b = geom.bbox;
          if (b) {
            f |= PICK_GEOM;
            boxes[k + 4] = b.x0;
            boxes[k + 5] = b.y0;
            boxes[k + 6] = b.x1;
            boxes[k + 7] = b.y1;
          }
          if (obj.shape.kind === "light") f |= PICK_LIGHT;
        }
      } else if (obj.planLines || this.cloudOf(obj)) {
        // tested point by point (hittest's clickHits)
        f = PICK_PLAN_LINES;
      }
      const c = obj.clip;
      if (f !== 0 && c) {
        f |= PICK_CLIP;
        boxes[k] = c.x0;
        boxes[k + 1] = c.y0;
        boxes[k + 2] = c.x1;
        boxes[k + 3] = c.y1;
      }
      flags[i] = f;
    }
    const bounds: PickBounds = { boxes, flags, key: newHeldKey() };
    watchHeldLayer(bounds, bounds.key);
    const prev = this.picks.get(layerId);
    if (prev) dropHeldLayer(prev.bounds.key);
    this.picks.set(layerId, { from: all, bounds });
    return bounds;
  }

  /** The box an object's geometry takes, before its viewport crop: its plan lines' or its geometry's; null when it has none. */
  private rawBox(obj: ObjectInfo): BBox | null {
    return obj.planLines ? planLinesBox(obj) : (this.geometry(obj)?.bbox ?? this.cloudOf(obj)?.box ?? null);
  }

  /** The point cloud a point-cloud object is, as plan reads it; undefined for any other object. */
  cloudOf(obj: ObjectInfo): PlanCloud | undefined {
    if (obj.type !== PLUGIN_TYPE || obj.shape || !this.doc) return undefined;
    const all = this.doc.pointClouds();
    if (!all.length) return undefined;
    if (this.planClouds?.from !== all) this.planClouds = { from: all, by: new Map(all.map((c) => [c.cloudId, planCloudOf(c)])) };
    return this.planClouds.by.get(obj.id);
  }

  /** Bounds of what is drawn of `obj`: its geometry's, cropped to its viewport; null when nothing shows, or it reaches further than the view goes (a damaged number in a file, which would leave the rest of the drawing a dot). */
  private shownBox(obj: ObjectInfo): BBox | null {
    const b = this.rawBox(obj);
    if (!b || !(b.x0 >= -FARTHEST && b.y0 >= -FARTHEST && b.x1 <= FARTHEST && b.y1 <= FARTHEST)) return null;
    const c = obj.clip;
    if (!c) return b;
    const x0 = Math.max(b.x0, c.x0);
    const y0 = Math.max(b.y0, c.y0);
    const x1 = Math.min(b.x1, c.x1);
    const y1 = Math.min(b.y1, c.y1);
    return x0 <= x1 && y0 <= y1 ? { x0, y0, x1, y1 } : null;
  }

  /** Id of the top-level object (outermost container) that `obj` belongs to. */
  topOf(obj: ObjectInfo): string {
    const memo = this.tops.get(obj.id);
    if (memo !== undefined) return memo;
    let cur = obj;
    for (let guard = 0; guard < 256; guard++) {
      const pid = cur.parentId;
      if (pid === null) break;
      const parent = this.doc?.object(pid);
      if (!parent) break;
      cur = parent;
    }
    this.tops.set(obj.id, cur.id);
    return cur.id;
  }

  /**
   * The object that is selected when `obj` is clicked while editing inside
   * group `scope` (null = the layer itself): the ancestor-or-self whose parent
   * is `scope`. Null when `obj` is not inside `scope`.
   */
  unitOf(obj: ObjectInfo, scope: string | null): string | null {
    if (scope === null) return this.topOf(obj);
    let cur = obj;
    for (let guard = 0; guard < 256; guard++) {
      if (cur.parentId === scope) return cur.id;
      const parent = cur.parentId === null ? null : this.doc?.object(cur.parentId);
      if (!parent) return null;
      cur = parent;
    }
    return null;
  }

  /**
   * What a click on `obj` selects (unitOf), but for a door, window or symbol set in a wall that
   * would be selected: that object, as Vectorworks picks a door out of its wall. The tools that
   * work on walls go on using unitOf.
   */
  pickedUnitOf(obj: ObjectInfo, scope: string | null): string | null {
    const unit = this.unitOf(obj, scope);
    if (unit === null || this.doc?.object(unit)?.type !== WALL_TYPE) return unit;
    const inner = this.unitOf(obj, unit);
    const t = inner === null ? undefined : this.doc?.object(inner)?.type;
    return t === PLUGIN_TYPE || t === SYMBOL_TYPE ? inner : unit;
  }

  /** True when `obj` or one of the containers around it is in `ids`. */
  within(obj: ObjectInfo, ids: ReadonlySet<string>): boolean {
    if (ids.size === 0) return false;
    let cur: ObjectInfo | null | undefined = obj;
    for (let guard = 0; cur && guard < 256; guard++) {
      if (ids.has(cur.id)) return true;
      cur = cur.parentId === null ? null : this.doc?.object(cur.parentId);
    }
    return false;
  }

  /**
   * Selectable objects of a layer with the bounds of their whole subtree: the
   * top-level objects, or the direct children of group `scope`.
   */
  topLevelEntries(layerId: string, scope: string | null = null): readonly TopEntry[] {
    const key = scope === null ? layerId : `${layerId}|${scope}`;
    const idx = this.index(layerId);
    const cached = this.topEntryCache.get(key);
    if (cached?.from === idx.objects) return cached.entries;
    const out: TopEntry[] = [];
    const units = scope === null ? idx.objects.filter((o) => o.parentId === null) : (idx.children.get(scope) ?? []);
    const pickable = (o: ObjectInfo): boolean => this.isClassPickable(o.classIndex) && !hiddenObjects().has(o.id) && !this.isLocked(o);
    for (const o of units) out.push(new LiveEntry(o.id, this.subtreeBBox(o, idx), o, pickable));
    this.topEntryCache.set(key, { from: idx.objects, entries: out });
    return out;
  }

  /**
   * The doors, windows and symbols set in the walls among `topLevelEntries`, with the bounds of each: a marquee
   * round one of them picks it out of its wall, as a click does (pickedUnitOf). Each carries its wall's id.
   */
  openingEntries(layerId: string, scope: string | null = null): readonly (TopEntry & { readonly wall: string })[] {
    const idx = this.index(layerId);
    const out: (TopEntry & { readonly wall: string })[] = [];
    const units = scope === null ? idx.objects.filter((o) => o.parentId === null) : (idx.children.get(scope) ?? []);
    const visible = (o: ObjectInfo): boolean => this.isClassPickable(o.classIndex) && !hiddenObjects().has(o.id) && !this.isLocked(o);
    for (const wall of units) {
      if (wall.type !== WALL_TYPE) continue;
      for (const o of idx.children.get(wall.id) ?? []) {
        if (o.type !== PLUGIN_TYPE && o.type !== SYMBOL_TYPE) continue;
        out.push({
          id: o.id,
          wall: wall.id,
          bbox: this.subtreeBBox(o, idx),
          visible: visible(o),
        });
      }
    }
    return out;
  }

  private subtreeBBox(root: ObjectInfo, idx: LayerIndex): BBox | null {
    let box: BBox | null = null;
    const stack: ObjectInfo[] = [root];
    for (let o = stack.pop(); o !== undefined; o = stack.pop()) {
      // what shows: a viewport's drawing only inside its box
      if (o.shape) box = unionBBox(box, this.shownBox(o));
      // a 3D object covers its stored plan bounds, whatever plan draws of it
      if (o.bounds) box = unionBBox(box, o.bounds);
      const cloud = o.shape ? undefined : this.cloudOf(o);
      if (cloud) box = unionBBox(box, cloud.box);
      const kids = idx.children.get(o.id);
      // one at a time: an imported drawing's group can hold too many for a spread
      if (kids) for (const k of kids) stack.push(k);
    }
    return box;
  }

  /** Whether an object is a hole of the polyline it sits in: drawn as an outline, never filled. */
  isHole(obj: ObjectInfo): boolean {
    if (obj.parentId === null) return false;
    return isHoleOf(obj, this.doc?.object(obj.parentId) ?? null);
  }

  /**
   * The fill outline of a polyline with holes: its own outline and each hole's, to be filled
   * even-odd so the holes stay open. Null when it has none, and then its own outline fills as usual.
   * Cached per polyline until its children or its geometry change.
   */
  holedFill(obj: ObjectInfo): Path2D | null {
    if (obj.kind !== "polyline") return null;
    const children = this.index(obj.layerId).children.get(obj.id);
    if (!children) return null;
    const geom = this.geometry(obj);
    if (!geom?.path) return null;
    const cached = this.holeFills.get(obj.id);
    if (cached && cached.children === children && cached.geom === geom) return cached.path;
    const holes: Path2D[] = [];
    for (const h of holesOf(obj, children)) {
      const p = this.geometry(h)?.path;
      if (p) holes.push(p);
    }
    let path: Path2D | null = null;
    if (holes.length > 0) {
      path = new Path2D();
      path.addPath(geom.path);
      for (const h of holes) path.addPath(h);
    }
    this.holeFills.set(obj.id, { children, geom, path });
    return path;
  }

  /** Cached geometry for a drawable object; null for containers. */
  geometry(obj: ObjectInfo): Geom | null {
    const shape = obj.shape;
    if (!shape) return null;
    const cached = this.geoms.get(obj.id);
    if (cached && cached.source === shape) return cached;
    const g = buildGeom(shape);
    this.geoms.set(obj.id, g);
    return g;
  }

  /** The point-cloud objects of the objects `ids` (each, or inside it), with the top object they are in. */
  cloudsIn(ids: Iterable<string>): { cloud: PlanCloud; top: string }[] {
    const out: { cloud: PlanCloud; top: string }[] = [];
    if (!this.doc?.pointClouds().length) return out;
    for (const top of ids) {
      const root = this.doc.object(top);
      if (!root) continue;
      const idx = this.index(root.layerId);
      const stack: ObjectInfo[] = [root];
      for (let o = stack.pop(); o !== undefined; o = stack.pop()) {
        const cloud = this.cloudOf(o);
        if (cloud) out.push({ cloud, top });
        const kids = idx.children.get(o.id);
        if (kids) for (const k of kids) stack.push(k);
      }
    }
    return out;
  }

  /** The objects drawn by plan lines (meshes, solids) of the objects `ids` (each, or inside it), with the top object they are in. */
  planLinesIn(ids: Iterable<string>): PlanSelected[] {
    const out: PlanSelected[] = [];
    for (const top of ids) {
      const root = this.doc?.object(top);
      if (!root) continue;
      const idx = this.index(root.layerId);
      const stack: ObjectInfo[] = [root];
      for (let o = stack.pop(); o !== undefined; o = stack.pop()) {
        const lines = o.shape ? undefined : o.planLines;
        const box = lines ? planLinesBox(o) : null;
        if (lines && box) out.push({ obj: o, lines, box, top });
        const kids = idx.children.get(o.id);
        if (kids) for (const k of kids) stack.push(k);
      }
    }
    return out;
  }

  /** Drawable objects belonging to the given top-level ids, descendants included. */
  expand(ids: Iterable<string>): Selected[] {
    const out: Selected[] = [];
    for (const top of ids) {
      const root = this.doc?.object(top);
      if (!root) continue;
      const idx = this.index(root.layerId);
      const stack: ObjectInfo[] = [root];
      for (let o = stack.pop(); o !== undefined; o = stack.pop()) {
        if (o.shape) out.push({ obj: o, top });
        const kids = idx.children.get(o.id);
        // one at a time: an imported drawing's group can hold too many for a spread
        if (kids) for (const k of kids) stack.push(k);
      }
    }
    return out;
  }

  /**
   * The bitmap of the picture a picture fill names (a negative fill pattern), decoded once and no larger than
   * PICTURE_MAX_PX on a side. Null while it decodes or when it cannot be read (the flat colour is drawn then);
   * `onReady` is called once it is there, so the caller can redraw.
   */
  picture(fillPattern: number, onReady: () => void): ImageBitmap | null {
    const index = -fillPattern;
    const entry = this.pictures.get(index);
    if (entry) return entry.bitmap;
    const next = { bitmap: null as ImageBitmap | null };
    this.pictures.set(index, next);
    const image = this.doc?.pictureImage(index) ?? null;
    if (!image) return null;
    const scale = Math.min(1, PICTURE_MAX_PX / Math.max(image.width, image.height));
    const options: ImageBitmapOptions | undefined = scale < 1 ? { resizeWidth: Math.round(image.width * scale), resizeHeight: Math.round(image.height * scale), resizeQuality: "high" } : undefined;
    createImageBitmap(new Blob([image.bytes as BlobPart], { type: image.mime }), options).then(
      (bmp) => {
        if (this.pictures.get(index) === next) {
          next.bitmap = bmp;
          this.rev++;
          onReady();
        } else {
          bmp.close();
        }
      },
      () => {
        // undecodable picture: the flat colour stays
      },
    );
    return null;
  }

  /**
   * Decoded bitmap of an image object. Returns null while decoding; `onReady`
   * is called once it is available so the caller can redraw.
   */
  bitmap(obj: ObjectInfo, shape: Shape, onReady: () => void): ImageBitmap | null {
    const entry = this.images.get(obj.id);
    if (entry && entry.source === shape) return entry.bitmap;
    entry?.bitmap?.close();
    const next: ImageEntry = { source: shape, bitmap: null };
    this.images.set(obj.id, next);
    if (!(shape.image || shape.heldImage) || !shape.imageMime) return null;
    const mime = shape.imageMime;
    // a big drawing's picture is read back from its file first (imageBytes)
    imageBytes(shape)
      .then((bytes) => {
        if (!bytes || this.images.get(obj.id) !== next) throw new Error("not wanted now");
        return createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
      })
      .then(
        (bmp) => {
          if (this.images.get(obj.id) === next) {
            next.bitmap = bmp;
            this.rev++;
            onReady();
          } else {
            bmp.close();
          }
        },
        () => {
          // undecodable or unreadable image: leave it empty until the shape changes
        },
      );
    return null;
  }

  private dropImage(id: string): void {
    this.images.get(id)?.bitmap?.close();
    this.images.delete(id);
  }

  private releaseImages(): void {
    for (const e of this.images.values()) e.bitmap?.close();
    this.images.clear();
    this.pagePictures.clear();
    for (const e of this.pictures.values()) e.bitmap?.close();
    this.pictures.clear();
  }
}
