// The placers: what a reader read (DXF and DWG entities, a PDF or EMF page, a mesh model) put into a
// drawing the way the editor's importers put it there, with no store, toasts or view. Each runs in one
// batch, so it is one change. They are the headless side of app/dxfImport.ts, app/pdfImport.ts and
// app/meshImport.ts: when one of those changes its placing, change the matching placer too.

import type { Attributes, EditSession, MeshGroupNode, MeshModel, MeshNode, NewShape, Pt, TextStyle } from "@rodeo.build/vwx";
import { dashesCache, dxfPlacements, type DxfDrawing, type DxfMesh, type DxfPlacement, type StyleMaker } from "@rodeo.build/dxf/read";
import { lineStyleMaker, type NamedDashes } from "@rodeo.build/vwx/dashes";
import { shapeAttrs } from "../import/shapeAttrs.ts";
import { pictureFit, pictureOpacity, pictureShow, type PictureBox } from "@rodeo.build/vwx/pictureFit";
import { setLayerProps } from "../app/raster/layerProps.ts";
import { cutPicture, decodePicture, drawPicture, type RasterPicture } from "@rodeo.build/vwx/pictureRaster";
import { pictureSize } from "@rodeo.build/svg/svgImage";
import { MAX_NESTED_SUBPATHS, type PdfPage } from "@rodeo.build/pdf/read";
import { gradientFills } from "@rodeo.build/pdf/pdfGradient";
import { pageShapes } from "../import/pdfPage.ts";
import { pageMapWorld, type PageMap } from "@rodeo.build/pdf/pageWorld";
import { type MeshFile, type MeshTree, type MeshTreeNode, shapeOnLayer } from "@rodeo.build/vwx/meshFile";
import { type FlatFaces, type MeshPart, treeFaces, treeLines, faceCount } from "@rodeo.build/format";

const MM_PER_PT = 25.4 / 72;
/** Pen weights are in mils, a thousandth of an inch: per millimetre and per point. */
const MILS_PER_MM = 1000 / 25.4;
/** Most meshes named after the file's objects; past it they stay unnamed, as each name takes one of the drawing's 65,535. */
const MAX_NAMED = 2000;
/** Coordinates and cross products closer to zero than this are zero. */
const EPS = 1e-7;
/** A mesh model's 2D object as the reader gives it: its geometry, its group, its colour and a text's size in points. */
type Drawn = NonNullable<MeshFile["shapes"]>[number];
/** The colour index of a file's colour, as the drawing's colour table gives it. */
type ColorOf = (c: NonNullable<MeshPart["color"]>) => number;

/** The index of the class named "None", where objects with no class of their own go, or undefined. */
export function noneClass(s: EditSession): number | undefined {
  return s.doc.classes().find((c) => c.name === "None")?.index;
}

/** A function giving the palette index of the drawing's colour nearest an (r, g, b) of 0 to 255 each. */
export function nearestColor(s: EditSession): (r: number, g: number, b: number) => number {
  const palette = s.doc
    .colors()
    .map((c) => {
      const n = /^#([0-9a-f]{6})/i.exec(c.css);
      return n ? { index: c.index, r: parseInt(n[1].slice(0, 2), 16), g: parseInt(n[1].slice(2, 4), 16), b: parseInt(n[1].slice(4, 6), 16) } : null;
    })
    .filter((c) => c !== null);
  const seen = new Map<string, number>();
  return (r0, g0, b0) => {
    const r = Math.round(r0);
    const g = Math.round(g0);
    const b = Math.round(b0);
    const key = `${r},${g},${b}`;
    let best = seen.get(key);
    if (best === undefined) {
      let d = Infinity;
      best = 0;
      for (const p of palette) {
        const e = (p.r - r) ** 2 + (p.g - g) ** 2 + (p.b - b) ** 2;
        if (e < d) {
          d = e;
          best = p.index;
        }
      }
      seen.set(key, best);
    }
    return best;
  };
}

/** Twice a ring's signed area. */
function area2(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x - pts[i].x) * (pts[j].y + pts[i].y);
  return a;
}

/** True when p lies inside the ring (even-odd). */
function inside(p: Pt, ring: readonly Pt[]): boolean {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
  }
  return on;
}

/** Filled rings as polygons: each outer ring with the holes directly inside it. */
export function fillShapes(rings: Pt[][]): { points: Pt[]; holes: boolean }[] {
  if (rings.length === 1 || rings.length > MAX_NESTED_SUBPATHS) return rings.map((points) => ({ points, holes: false }));
  const sized = rings.map((points) => ({ points, size: Math.abs(area2(points)), depth: 0, parent: -1 })).sort((a, b) => b.size - a.size);
  for (let i = 0; i < sized.length; i++) {
    // the smallest ring holding this one is the one checked last
    for (let j = i - 1; j >= 0; j--) {
      if (inside(sized[i].points[0], sized[j].points)) {
        sized[i].parent = j;
        sized[i].depth = sized[j].depth + 1;
        break;
      }
    }
  }
  const out: { points: Pt[]; holes: boolean }[] = [];
  sized.forEach((r, i) => {
    if (r.depth % 2 === 1) return;
    const holes = sized.filter((x) => x.parent === i && x.depth % 2 === 1).map((x) => x.points);
    out.push({ points: holes.length ? joinHoles(r.points, holes) : r.points, holes: holes.length > 0 });
  });
  return out;
}

/**
 * Joins holes into their outer ring, so that one ring fills correctly. Each hole is bridged from
 * its leftmost vertex to a visible vertex of the ring: the ring runs to the bridge, once round the
 * hole, back, and on. The bridge is walked both ways, so it has no width or area.
 */
function joinHoles(outer: readonly Pt[], holes: readonly Pt[][]): Pt[] {
  let ring: Pt[] = outer.map((p) => ({ x: p.x, y: p.y }));
  const pending = holes.filter((h) => h.length >= 3).sort((a, b) => maxX(b) - maxX(a));
  for (const hole of pending) {
    const m = leftmost(hole);
    const at = bridgeFrom(ring, hole, hole[m]);
    const loop = [...hole.slice(m), ...hole.slice(0, m), hole[m]];
    ring = [...ring.slice(0, at + 1), ...loop, ring[at], ...ring.slice(at + 1)];
  }
  return ring;
}

function maxX(pts: readonly Pt[]): number {
  return Math.max(...pts.map((p) => p.x));
}

function leftmost(pts: readonly Pt[]): number {
  let best = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].x < pts[best].x) best = i;
  return best;
}

/** Index of the ring vertex the hole's bridge goes to: the nearest one the segment from `m` reaches without crossing an edge. */
function bridgeFrom(ring: readonly Pt[], hole: readonly Pt[], m: Pt): number {
  const edges = [...edgesOf(ring), ...edgesOf(hole)];
  const order = ring.map((_, i) => i).sort((i, j) => Math.hypot(ring[i].x - m.x, ring[i].y - m.y) - Math.hypot(ring[j].x - m.x, ring[j].y - m.y));
  for (const i of order) {
    const p = ring[i];
    const clear = edges.every(([a, b]) => samePoint(a, p) || samePoint(b, p) || samePoint(a, m) || samePoint(b, m) || !meets(m, p, a, b));
    if (clear) return i;
  }
  return order[0];
}

function edgesOf(pts: readonly Pt[]): [Pt, Pt][] {
  return pts.map((p, i): [Pt, Pt] => [p, pts[(i + 1) % pts.length]]);
}

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

/** True when segments ab and cd meet, touching included. */
function meets(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = sideOf(c, d, a);
  const d2 = sideOf(c, d, b);
  const d3 = sideOf(a, b, c);
  const d4 = sideOf(a, b, d);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (d1 === 0 && within(c, d, a)) || (d2 === 0 && within(c, d, b)) || (d3 === 0 && within(a, b, c)) || (d4 === 0 && within(a, b, d));
}

/** Which side of the line from a to b the point p is on: 1 left, -1 right, 0 on it. */
function sideOf(a: Pt, b: Pt, p: Pt): number {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  return cross > EPS ? 1 : cross < -EPS ? -1 : 0;
}

/** True when p lies in the box of segment ab; for a point known to be on the segment's line, that is on the segment. */
function within(a: Pt, b: Pt, p: Pt): boolean {
  return p.x >= Math.min(a.x, b.x) - EPS && p.x <= Math.max(a.x, b.x) + EPS && p.y >= Math.min(a.y, b.y) - EPS && p.y <= Math.max(a.y, b.y) + EPS;
}

/** An IMAGE's picture as the converter draws it: placed in `box`, or "clipped away", or left as its outline for `why`. */
type PictureOutcome =
  | { kind: "placed"; box: PictureBox; bytes: Uint8Array; mime: "image/png" | "image/jpeg"; width: number; height: number }
  | { kind: "clipped away" }
  | { kind: "outline"; why: string };

/**
 * An IMAGE's picture as app/dxfImport.ts places it. A picture square to the axes and shown whole, unmirrored, is its own
 * PNG or JPEG bytes (no decode). One square to the axes but cut or mirrored is cut to the part that shows (cutPicture); a
 * turned one, or one whose clip isn't a rectangle, is drawn on a canvas at its angle (drawPicture). Both drawn kinds are
 * PNG, and go in at the box the app uses: the cut rectangle, or the axis box of the corners cut to the clip's box.
 */
function pictureOf(picture: {
  readonly corners: readonly Pt[];
  readonly clip: readonly Pt[] | null;
  readonly bytes: Uint8Array;
  readonly inverted?: boolean;
}): PictureOutcome {
  const { corners, clip, bytes } = picture;
  const inverted = picture.inverted === true;
  const fit = pictureFit(corners, clip, inverted);
  if (fit === "clipped away") return { kind: "clipped away" };
  const square = typeof fit === "object" && !fit.wholeForClip;
  if (typeof fit === "object" && square) {
    const { left, top, right, bottom } = fit.part;
    const whole = left <= 1e-9 && top <= 1e-9 && right >= 1 - 1e-9 && bottom >= 1 - 1e-9;
    const kind = bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : null;
    const size = kind && whole && !fit.flipX && !fit.flipY ? pictureSize(bytes) : null;
    if (kind && size) return { kind: "placed", box: fit.show, bytes, mime: kind, width: size.width, height: size.height };
  }
  const decoded = decodePicture(bytes);
  if (typeof decoded === "string") return { kind: "outline", why: `IMAGE picture ${decoded} (drawn as its outline)` };
  let box: PictureBox;
  let raster: RasterPicture | null;
  if (square) {
    box = fit.show;
    raster = cutPicture(decoded, fit);
  } else {
    const show = pictureShow(corners, clip, inverted);
    if (show === "clipped away") return { kind: "clipped away" };
    box = show;
    raster = drawPicture(decoded, corners, clip, inverted);
  }
  if (!raster) return { kind: "outline", why: "IMAGE picture has no area (drawn as its outline)" };
  return { kind: "placed", box, bytes: raster.bytes, mime: "image/png", width: raster.width, height: raster.height };
}

/** Places a DXF or DWG drawing's objects on `layerId` as dxfImport.ts does; returns how many were made and what was left out. */
export function placeDxf(s: EditSession, layerId: string, drawing: DxfDrawing): { count: number; skipped: Record<string, number> } {
  const placements = dxfPlacements(drawing, drawing.mmPerUnit);
  const skipped: Record<string, number> = { ...drawing.skipped };
  const colorOf = nearestColor(s);
  const paletteOf = (rgb: number): number => colorOf((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
  let count = 0;

  s.batch(() => {
    const classes = new Map<string, number | undefined>();
    // a DXF layer is a class of the same name: an existing one is reused, otherwise one is made
    const classOf = (layer: string): number | undefined => {
      if (classes.has(layer)) return classes.get(layer);
      let index: number | undefined = s.doc.classes().find((c) => c.name.toLowerCase() === layer.toLowerCase())?.index;
      if (index === undefined) {
        try {
          index = s.createClass(layer);
          // what is on a layer that is off or frozen stays out of sight, as in AutoCAD
          if (drawing.hiddenLayers.has(layer.toUpperCase())) s.setClassVisibility(index, "hidden");
        } catch {
          // the name is taken by a layer, symbol or line type: the objects use the None class
          index = noneClass(s);
        }
      }
      classes.set(layer, index);
      return index;
    };
    // dashed line types made as the editor makes them (no resource-browser previews here)
    const lineStyleOf = lineStyleMaker(s, drawing.mmPerUnit, s.doc.layers().find((l) => l.id === layerId)?.scale ?? 1);
    lineStyleOf.prime(placements.map((p) => p.style.lineType));
    const attrsOf = (p: DxfPlacement): Partial<Attributes> => {
      const color = paletteOf(p.style.color);
      // a see-through entity keeps its transparency as its opacity, in per cent
      const opacity = Math.round((p.style.opacity ?? 1) * 100);
      if (p.filled) return { lineStyle: 0, fillPattern: 1, fillFore: color, fillBack: color, fillOpacity: opacity };
      const weight = p.style.weight !== null ? { lineWeight: Math.max(1, Math.round(p.style.weight * MILS_PER_MM)) } : {};
      const pen = p.text ? {} : { lineStyle: lineStyleOf(p.style.lineType), ...weight };
      return { ...pen, penFore: color, penOpacity: opacity, fillPattern: 0 };
    };
    // an object the document cannot hold is left out, like one the reader skipped
    const leftOut = (p: DxfPlacement): void => {
      skipped[p.type] = (skipped[p.type] ?? 0) + 1;
    };
    type Item = { p: DxfPlacement; shape: NewShape; cls: number | undefined; attrs: Partial<Attributes>; id?: string };
    // each add rebuilds the document, so the objects go in as one add, each with its class and
    // attributes, in the file's order; when the document refuses an add, its two halves go in
    // apart, down to the one object it cannot hold, which is left out
    const place = (items: readonly Item[]): void => {
      if (items.length === 0) return;
      try {
        s.addObjects(layerId, items.map((it) => it.shape), items.map((it) => it.cls), items.map((it) => it.attrs)).forEach((id, k) => (items[k].id = id));
        count += items.length;
      } catch {
        if (items.length === 1) {
          leftOut(items[0].p);
          return;
        }
        const half = items.length >> 1;
        place(items.slice(0, half));
        place(items.slice(half));
      }
    };
    const items: Item[] = [];
    for (const p of placements) {
      let cls: number | undefined;
      let attrs: Partial<Attributes>;
      try {
        cls = classOf(p.layer);
        attrs = attrsOf(p);
      } catch {
        leftOut(p);
        continue;
      }
      // a picture is placed as the app places it (app/dxfImport.ts): drawn as a PNG at the box the app uses, and an
      // IMAGE that can't be drawn (no picture to copy, a kind or a file the decoder refuses) stays its outline and is counted
      if (p.picture) {
        const drawn = pictureOf(p.picture);
        if (drawn.kind === "clipped away") {
          skipped["IMAGE clipped away"] = (skipped["IMAGE clipped away"] ?? 0) + 1;
          continue;
        }
        if (drawn.kind === "outline") {
          skipped[drawn.why] = (skipped[drawn.why] ?? 0) + 1;
        } else if (!s.canAdd("image")) {
          skipped["IMAGE (drawing has no picture to copy)"] = (skipped["IMAGE (drawing has no picture to copy)"] ?? 0) + 1;
        } else {
          const { box, bytes, mime, width, height } = drawn;
          items.push({ p, shape: { kind: "image", ...box, bytes, mime, width, height }, cls, attrs: {} });
          continue;
        }
      }
      // a text is made turned and justified about its anchor
      if (p.shape.kind === "text" && p.text) {
        items.push({ p, shape: { ...p.shape, hAlign: p.text.hAlign, vAlign: p.text.vAlign, angle: p.text.angle }, cls, attrs });
        continue;
      }
      // a fill with holes becomes one polygon per outer ring, with each hole joined into its ring
      const shapes: NewShape[] = p.rings ? fillShapes(p.rings).map((f) => ({ kind: "polygon", points: f.points, closed: true })) : [p.shape];
      for (const shape of shapes) items.push({ p, shape, cls, attrs });
    }
    place(items);
    // a faded picture (283) is see-through by 100 less its fade, its pixels kept, as the app gives it (app/dxfImport.ts)
    const byFade = new Map<number, string[]>();
    for (const it of items) {
      const fade = it.p.picture?.fade ?? 0;
      if (it.id && it.shape.kind === "image" && fade > 0) byFade.set(fade, [...(byFade.get(fade) ?? []), it.id]);
    }
    for (const [fade, faded] of byFade) setLayerProps(s, faded, { opacity: Math.round(pictureOpacity(fade) * 100) });
    // the 3D surfaces (3DFACE, polyface and polygon meshes, MESH) are meshes, one per entity, filled in
    // their colour; one add per class, as the objects go, and a surface the document cannot hold is left out
    const attrsByColor = new Map<number, Partial<Attributes>>();
    const byClass = new Map<number | undefined, { m: DxfMesh; attrs: Partial<Attributes> }[]>();
    for (const m of drawing.meshes) {
      try {
        const color = paletteOf(m.style.color);
        let attrs = attrsByColor.get(color);
        if (!attrs) {
          // the pen draws its outline from above in plan
          attrs = { lineStyle: 2, penFore: color, penOpacity: 100, fillPattern: 1, fillFore: color, fillBack: color, fillOpacity: 100 };
          attrsByColor.set(color, attrs);
        }
        const cls = classOf(m.layer);
        const items = byClass.get(cls) ?? [];
        items.push({ m, attrs });
        byClass.set(cls, items);
      } catch {
        skipped[m.type] = (skipped[m.type] ?? 0) + 1;
      }
    }
    for (const [cls, items] of byClass) {
      const parts = items.map((it) => it.m.faces.map((f) => f.map((v) => v * drawing.mmPerUnit)));
      try {
        count += s.addMeshes(layerId, parts, cls, items.map((it) => it.attrs)).length;
      } catch {
        // a batch the document refuses goes one surface at a time, to leave out just the ones it cannot hold
        items.forEach((it, i) => {
          try {
            count += s.addMeshes(layerId, [parts[i]], cls, it.attrs).length;
          } catch {
            skipped[it.m.type] = (skipped[it.m.type] ?? 0) + 1;
          }
        });
      }
    }
  });
  return { count, skipped };
}

/**
 * Places a PDF or EMF page on `layerId` at 1:`scale` as pdfImport.ts does, its lower left at the origin. Its shapes come
 * from pageShapes (the app's own shape making, pictures included), and are put in as commitPage puts them: the PDF
 * layers as classes, the colours in the drawing's colour table, dashes as line types, texts' faces, gradients and
 * see-through opacities. Returns the count, what was left out, and how many pictures were placed.
 */
export async function placePage(s: EditSession, layerId: string, page: PdfPage, scale: number): Promise<{ count: number; skipped: Record<string, number>; pictures: number }> {
  const k = MM_PER_PT * scale;
  const map: PageMap = { kind: "scale", k };
  const placed = await pageShapes(page, {
    world: pageMapWorld(map),
    map,
    k,
    lines: true,
    text: s.canAdd("text"),
    pictures: s.canAdd("image"),
    fillRings: fillShapes,
  });
  const skipped: Record<string, number> = { ...placed.skipped };
  if (placed.shapes.length === 0) return { count: 0, skipped, pictures: 0 };
  // dash patterns are in page points: paper points at the chosen scale over the layer's
  const layerScale = s.doc.layers().find((l) => l.id === layerId)?.scale ?? 1;
  const paperInchesPerPoint = scale / (layerScale > 0 ? layerScale : 1) / 72;
  let ids: string[] = [];
  s.batch(() => {
    const none = noneClass(s);
    const classes = new Map<string, number | undefined>();
    // a PDF layer is a class of the same name: an existing one is reused, otherwise one is made
    const classOf = (layer: string | undefined): number | undefined => {
      if (layer === undefined) return none;
      if (classes.has(layer)) return classes.get(layer);
      let index: number | undefined = s.doc.classes().find((c) => c.name.toLowerCase() === layer.toLowerCase())?.index;
      if (index === undefined) {
        try {
          index = s.createClass(layer);
        } catch {
          index = none;
        }
      }
      classes.set(layer, index);
      return index;
    };
    // the page's colours exactly, added to the colour table as the app adds them (pdfImport's commitPage)
    const coarse = colorBudget(placed.colors, MAX_PDF_COLORS);
    const unique = [...new Set(coarse)];
    const added = s.addColors(unique);
    const byHex = new Map(unique.map((c, i) => [c, added[i]] as const));
    const palette = coarse.map((c) => byHex.get(c) ?? 0);
    const styleOf = pdfLineStyles(s, paperInchesPerPoint);
    styleOf.prime(placed.dashes.flatMap((d) => (d ? [d] : [])));
    const looks = placed.attrs.map((a, i) => {
      if (!a) return a;
      const c: Partial<Attributes> = { ...a };
      if (c.penFore !== undefined) c.penFore = palette[c.penFore];
      if (c.fillFore !== undefined) c.fillFore = palette[c.fillFore];
      if (c.fillBack !== undefined) c.fillBack = palette[c.fillBack];
      const dash = placed.dashes[i];
      return dash ? { ...c, lineStyle: styleOf(dash) } : c;
    });
    ids = s.addObjects(layerId, placed.shapes, placed.layers.map(classOf), looks);
    gradientFills(s, ids, placed.grads);
    textFaces(s, ids, placed.faces);
    for (const pct of new Set(placed.seeThrough.values())) setLayerProps(s, [...placed.seeThrough].filter(([, v]) => v === pct).map(([i]) => ids[i]), { opacity: pct });
  });
  return { count: ids.length, skipped, pictures: placed.pictures };
}

/** Most colours one placed page adds to the drawing's colour table; past it, its colours are rounded to fewer levels (pdfImport's MAX_PDF_COLORS). */
const MAX_PDF_COLORS = 4096;

/**
 * Colours ("#rrggbb") as they are, or, when there are more than `max` different ones, each channel rounded to steps of
 * 2, 4, 8… levels until no more than `max` are left. The same rule as app/pdfImport.ts's colorBudget; keep them in step.
 */
function colorBudget(colors: readonly string[], max: number): string[] {
  let out = [...colors];
  for (let step = 2; new Set(out).size > max && step <= 128; step *= 2) {
    out = colors.map((c) => "#" + [1, 3, 5].map((i) => Math.min(255, Math.round(parseInt(c.slice(i, i + 2), 16) / step) * step).toString(16).padStart(2, "0")).join(""));
  }
  return out;
}

/**
 * Gives the placed texts their face, bold and italic (pdfImport's textFaces): texts alike take one step, and a face the
 * drawing's font list lacks is left out while bold and italic are kept.
 */
function textFaces(s: EditSession, ids: readonly string[], faces: ReadonlyMap<number, TextStyle>): void {
  const alike = new Map<string, { style: TextStyle; ids: string[] }>();
  for (const [i, style] of faces) {
    const id = ids[i];
    if (id === undefined) continue;
    const key = `${style.font ?? ""}|${style.bold ? 1 : 0}|${style.italic ? 1 : 0}`;
    const group = alike.get(key);
    if (group) group.ids.push(id);
    else alike.set(key, { style, ids: [id] });
  }
  for (const { style, ids: some } of alike.values()) {
    try {
      s.setTextStyle(some, style);
    } catch {
      const { font: _, ...rest } = style;
      if (rest.bold || rest.italic) s.setTextStyle(some, rest);
    }
  }
}

/**
 * The line style a PDF dash pattern (points, dash positive and gap negative) draws with (pdfImport's pdfLineStyles): one
 * of the drawing's line types with the same dashes on paper, or a new one named after the pattern. Made without the
 * editor's previews, as lineStyleMaker makes a DXF's line types here.
 */
function pdfLineStyles(s: EditSession, paperInchesPerPoint: number): StyleMaker<readonly number[]> {
  const made = new Map<string, number>();
  const dashesOf = dashesCache(paperInchesPerPoint);
  const styleOf = (pattern: readonly number[]): number => {
    const dashes = dashesOf.of(pattern);
    if (!dashes) return 2;
    const key = dashes.join(",");
    const known = made.get(key);
    if (known !== undefined) return known;
    const same = s.doc.lineTypes().find((t) => t.dashes.length === dashes.length && t.dashes.every((v, i) => Math.abs(v - dashes[i]) <= 1e-6 * Math.max(1, v)));
    let style = same?.style ?? 2;
    if (!same) {
      const base = `PDF dash ${pattern.map((d) => Math.round(Math.abs(d) * 100) / 100).join(" ")}`;
      const taken = (n: string): boolean =>
        s.doc.classes().some((c) => c.name === n) || s.doc.layers().some((l) => l.name === n) || s.doc.resources().some((r) => r.name === n);
      const name = [base, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base} ${n}`)].find((n) => !taken(n));
      try {
        if (name) style = -s.createLineType(name, dashes, new Map());
      } catch {
        // a line type that cannot be made draws solid
      }
    }
    made.set(key, style);
    return style;
  };
  return Object.assign(styleOf, { prime: (patterns: readonly (readonly number[])[]) => dashesOf.prime(patterns) });
}

/** Places a mesh model on `layerId` as meshImport.ts does, in one model; returns the counts and what was left out. */
export function placeMesh(
  s: EditSession,
  layerId: string,
  model: MeshFile,
  settings: { mm: number; yUp: boolean },
  base: string,
  named: boolean,
): { count: number; meshes: number; faces: number; symbols: number; instances: number; flat: number; skipped: Record<string, number> } {
  const skipped: Record<string, number> = { ...model.skipped };
  if (model.textures?.length) skipped["texture (kept as colour)"] = model.textures.length;
  const none = requireNone(s);
  const scale = layerScaleOf(s, layerId);
  return s.batch(() => {
    const built = model.tree ? treeModel(s, model, model.tree, named, none, scale) : flatModel(s, model, settings, named, none, scale);
    if (!built) return { count: 0, meshes: 0, faces: 0, symbols: 0, instances: 0, flat: 0, skipped };
    const made = s.addMeshModel(layerId, built.model, none);
    nameGroup(s, made.id, base);
    // 2D objects the drawing has no template for are left out, as the editor counts them
    if (built.twoD > made.flat) skipped["2D object"] = (skipped["2D object"] ?? 0) + built.twoD - made.flat;
    return {
      count: made.meshes + made.lines + made.loci + made.flat + made.instances,
      meshes: made.meshes,
      faces: built.faces,
      symbols: made.symbols.length,
      instances: made.instances,
      flat: made.flat,
      skipped,
    };
  });
}

/** The class a model's parts go in when they have none of their own: the None class, or a refusal when the drawing has none. */
function requireNone(s: EditSession): number {
  const none = noneClass(s);
  if (none === undefined) throw new Error("the drawing has no None class to hold its objects");
  return none;
}

/** The layer's scale, which sizes the text a file gives in points; 1 when the layer isn't there. */
function layerScaleOf(s: EditSession, layerId: string): number {
  return s.doc.layers().find((l) => l.id === layerId)?.scale || 1;
}

/** A 2D object as a model's shape: a text given in points takes the layer's scale, and its colour is its pen. */
function drawnObject(sh: Drawn, scale: number, colorOf: ColorOf, styles: Styles): { shape: NewShape; attrs: Partial<Attributes> | undefined } {
  const shape: NewShape = shapeOnLayer(sh, scale);
  return { shape, attrs: shapeAttrs(undefined, colorOf, sh, styles.styleOf, styles.printedStyleOf) };
}

/** The line styles a model's 2D objects and lines draw with: their dashes in millimetres at the layer's scale, or printed at paper size. */
interface Styles {
  readonly styleOf: (lt: NamedDashes | null) => number;
  readonly printedStyleOf: (lt: NamedDashes | null) => number;
}

/** As meshImport.ts makes them (lineStyles), without the line types' previews. */
function stylesOf(s: EditSession, scale: number): Styles {
  return { styleOf: lineStyleMaker(s, 1, scale), printedStyleOf: lineStyleMaker(s, 1, 1) };
}

/** The model of a flat file: its parts and 2D objects, each group's in one node, or a top node with the groups in it. Null when there is nothing to place. */
function flatModel(s: EditSession, model: MeshFile, settings: { mm: number; yUp: boolean }, named: boolean, none: number, scale: number): { model: MeshModel; faces: number; twoD: number } | null {
  const { mm, yUp } = settings;
  // y up turns into z up: (x, y, z) to (x, −z, y), and each millimetre scale. One pass over each part's corners into a
  // new xyz, its starts as the reader gave them: no array for a face (vwx's MeshNode holds each part flat).
  const parts = model.parts.map((p): FlatFaces => {
    const xyz = new Float64Array(p.xyz.length);
    for (let k = 0; k + 2 < p.xyz.length; k += 3) {
      const x = p.xyz[k]!;
      const y = p.xyz[k + 1]!;
      const z = p.xyz[k + 2]!;
      xyz[k] = x * mm;
      xyz[k + 1] = (yUp ? -z : y) * mm;
      xyz[k + 2] = (yUp ? y : z) * mm;
    }
    return { xyz, starts: p.starts };
  });
  const shapes = model.shapes ?? [];
  const faces = parts.reduce((n, p) => n + faceCount(p), 0);
  if (faces === 0 && shapes.length === 0) return null;

  // parts and 2D objects by what holds them in the file (IFC storeys, USD prims, Rhino layers, SketchUp groups), in the file's order
  const groups = new Map<string, { parts: number[]; shapes: number[] }>();
  const groupOf = (k: string): { parts: number[]; shapes: number[] } => {
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { parts: [], shapes: [] }));
    return g;
  };
  parts.forEach((p, i) => {
    if (faceCount(p)) groupOf(model.parts[i].group ?? "").parts.push(i);
  });
  shapes.forEach((sh, i) => groupOf(sh.group ?? "").shapes.push(i));

  const tagged = model.parts.some((p) => p.tag);
  const classOf = tagClasses(s, none);
  const classes = tagged ? model.parts.map((p) => classOf(p.tag)) : undefined;
  const colorOf = exactColors(s, [...model.parts.map((p) => p.color), ...shapes.flatMap((sh) => [sh.color, sh.fill ?? undefined])]);
  const styles = stylesOf(s, scale);
  const attrs = model.parts.map(attrsMaker(colorOf));
  const names = named && model.parts.length <= MAX_NAMED ? model.parts.map((p) => p.name) : undefined;
  const node = (g: { parts: number[]; shapes: number[] }): MeshNode => ({
    parts: g.parts.map((i) => parts[i]),
    attrs: g.parts.map((i) => attrs[i]),
    ...(classes ? { classes: g.parts.map((i) => classes[i]) } : {}),
    ...(names ? { names: g.parts.map((i) => names[i]) } : {}),
    shapes: g.shapes.map((i) => drawnObject(shapes[i], scale, colorOf, styles)),
  });
  const top: MeshNode =
    groups.size >= 2
      ? { groups: [...groups].map(([name, g]): MeshGroupNode => ({ ...node(g), name })) }
      : node([...groups.values()][0]);
  return { model: { symbols: [], top }, faces, twoD: shapes.length };
}

/** A tree model (a SketchUp file's components): each container in millimetres, its tags as classes, its symbols and instances. Null when there is nothing to place. */
function treeModel(s: EditSession, model: MeshFile, tree: MeshTree, named: boolean, none: number, scale: number): { model: MeshModel; faces: number; twoD: number } | null {
  const mm = model.frame?.mm ?? 1;
  const faces = treeFaces(tree);
  const loose = treeLines(tree);
  if (faces === 0 && loose.lines === 0 && loose.points === 0 && loose.shapes === 0) return null;
  // a SketchUp part is a tag's and material's faces, not an object of the file's, so its meshes are left unnamed where the caller says
  const nameParts = named && treeNodes(tree).reduce((k, n) => k + n.parts.length, 0) <= MAX_NAMED;
  const classOf = tagClasses(s, none);
  const colorOf = exactColors(s, [...treeColors(tree), ...(model.tags ?? []).map((t) => t.color)]);
  // a class for each tag the file lists, in its order (a new class goes in before the drawing's last, so with only
  // None the last is made first); one made for it in the tag's colour (a new class copies the one before it)
  const tags = model.tags ?? [];
  for (const { name, color } of s.doc.classes().length <= 1 && tags.length > 1 ? [tags[tags.length - 1], ...tags.slice(0, -1)] : tags) {
    const index = classOf(name);
    if (color && classOf.made(name) === index) s.setClassAttributes(index, { penFore: colorOf(color) });
  }
  for (const tag of model.hiddenTags ?? []) {
    const index = classOf.made(tag);
    if (index !== undefined) s.setClassVisibility(index, "hidden");
  }
  const attrsOf = attrsMaker(colorOf);
  const styles = stylesOf(s, scale);
  // each container in millimetres, its tags as classes; a matrix's offset scales, its axes don't
  const node = (n: MeshTreeNode): MeshNode => ({
    parts: n.parts.map((p): FlatFaces => ({ xyz: p.xyz.map((v) => v * mm), starts: p.starts })),
    attrs: n.parts.map((p) => attrsOf(p)),
    classes: n.parts.map((p) => classOf(p.tag)),
    ...(nameParts ? { names: n.parts.map((p) => p.name) } : {}),
    // a line with a colour, weight or dashes of its own (a Rhino curve in 3D) takes them as a 2D object does
    lines: (n.lines ?? []).map((q) => {
      const attrs = shapeAttrs(undefined, colorOf, q, styles.styleOf, styles.printedStyleOf);
      return { points: q.points.map((v) => v * mm), closed: q.closed, classIndex: classOf(q.tag), ...(attrs ? { attrs } : {}) };
    }),
    loci: (n.points ?? []).map((q) => ({ at: q.at.map((v) => v * mm), classIndex: classOf(q.tag) })),
    shapes: (n.shapes ?? []).map((sh) => ({ ...drawnObject(sh, scale, colorOf, styles), ...(sh.tag ? { classIndex: classOf(sh.tag) } : {}) })),
    groups: n.groups.map((g) => ({ ...node(g), name: g.name, ...(g.tag ? { classIndex: classOf(g.tag) } : {}) })),
    instances: n.instances.map((i) => ({
      symbol: i.symbol,
      matrix: i.matrix.map((v, k) => (k >= 9 ? v * mm : v)),
      ...(i.name ? { name: i.name } : {}),
      ...(i.tag ? { classIndex: classOf(i.tag) } : {}),
    })),
  });
  const symbols = tree.symbols.map((x) => ({ name: x.name, content: node(x.content) }));
  const top = node(tree.top);
  // a tag the file hides hides the class made for it (a class the drawing had keeps its own visibility)
  for (const tag of model.hiddenTags ?? []) {
    const c = classOf.made(tag);
    if (c !== undefined) s.setClassVisibility(c, "hidden");
  }
  return { model: { symbols, top }, faces, twoD: loose.shapes };
}

/** Every container of a tree, each symbol's once. */
function treeNodes(tree: MeshTree): MeshTreeNode[] {
  const out: MeshTreeNode[] = [];
  const walk = (n: MeshTreeNode): void => {
    out.push(n);
    n.groups.forEach(walk);
  };
  tree.symbols.forEach((x) => walk(x.content));
  walk(tree.top);
  return out;
}

/** Every part's and 2D object's colour in a tree, each symbol's once. */
function treeColors(tree: MeshTree): (MeshPart["color"] | undefined)[] {
  return treeNodes(tree).flatMap((n) => [...n.parts.map((p) => p.color), ...(n.shapes ?? []).flatMap((sh) => [sh.color, sh.fill ?? undefined]), ...(n.lines ?? []).map((q) => q.color)]);
}

/**
 * The colour index for each of a file's colours, exactly: the drawing's colour where it has it, else
 * one added to its colour table. Called once with every colour the import uses.
 */
function exactColors(s: EditSession, colors: readonly (MeshPart["color"] | undefined)[]): ColorOf {
  const css = [...new Set(colors.flatMap((c) => (c ? [hex(c)] : [])))];
  const indices = s.addColors(css);
  return (c) => indices[css.indexOf(hex(c))];
}

/** "#rrggbb" for a file's colour (channels 0..1). */
function hex(c: { r: number; g: number; b: number }): string {
  return "#" + [c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
}

/** A part's attributes: its colour as its fill, and its opacity; none for a part without a colour. */
function attrsMaker(colorOf: ColorOf): (p: MeshPart) => Partial<Attributes> | undefined {
  return (p) => {
    if (!p.color) return undefined;
    const c = colorOf(p.color);
    return { fillPattern: 1, fillFore: c, fillBack: c, fillOpacity: Math.round(100 * (p.opacity ?? 1)) };
  };
}

/**
 * A tag's class: one of the same name, reused, otherwise made; the None class for no tag, or when the
 * name is taken by a layer, symbol or line type. `made(tag)` is the class made for a tag, if one was.
 */
function tagClasses(s: EditSession, none: number): ((tag: string | undefined) => number) & { made(tag: string): number | undefined } {
  const known = new Map<string, number>();
  const made = new Map<string, number>();
  const of = (tag: string | undefined): number => {
    if (!tag) return none;
    let index = known.get(tag) ?? s.doc.classes().find((c) => c.name.toLowerCase() === tag.toLowerCase())?.index;
    if (index === undefined) {
      try {
        index = s.createClass(tag);
        made.set(tag, index);
      } catch {
        index = none;
      }
    }
    known.set(tag, index);
    return index;
  };
  return Object.assign(of, { made: (tag: string) => made.get(tag) });
}

/** Names the group `base`, else `base 2`, `base 3`… when another object, layer or class has the name. */
function nameGroup(s: EditSession, id: string, base: string): void {
  for (let n = 1; n < 1000; n++) {
    try {
      s.setObjectName(id, n === 1 ? base : `${base} ${n}`);
      return;
    } catch {
      // taken: the next number
    }
  }
}
