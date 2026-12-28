// DWFx pages, the XPS side (no DOM). A DWFx page is an XPS FixedPage: a tree of Canvas, Path and Glyphs
// elements in 1/96 inch, Y down, with Path data in the XPS mini-language (ECMA-388, section 2.3). readXpsPage
// walks one page and returns its paths and text as DxfEntity shapes in millimetres, with the sheet's centre at
// 0, 0 and Y up, which is the form the layouts of a DxfDrawing take (packages/dxf/src/read.ts). The affine helpers here
// are shared with the W2D reader (dwfW2d.ts). The reading follows flyfish-dev/dwf-viewer (AGPL-3.0, the same
// licence as Rodeo): its XPS renderer (src/render/XpsRenderer.ts) and path parser (src/render/xpsPath.ts) for
// which elements and attributes are read, and ECMA-388 (XPS, published) for the Path mini-language.

import type { Pt } from "@rodeo.build/vwx/types";
import type { DxfEntity, DxfShape, DxfStyle } from "@rodeo.build/dxf/read";
import type { XmlNode } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { pathDataOfFlat, type FlatPathData } from "./dwfFlat.ts";
import { wasm } from "./wasm.ts";

/** An affine map [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f (the SVG and XPS MatrixTransform convention). */
export type Affine = readonly [number, number, number, number, number, number];

export const IDENTITY_AFFINE: Affine = [1, 0, 0, 1, 0, 0];

/** The map that applies `b` first and then `a`. */
export function mulAffine(a: Affine, b: Affine): Affine {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function applyAffine(m: Affine, p: Pt): Pt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** The mean stretch of a map: the square root of its determinant's size, so a length scales by it. */
export function affineScale(m: Affine): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** The counts of what a reader left out, by name. */
export type Skipped = Record<string, number>;

export function count(skipped: Skipped, name: string, n = 1): void {
  skipped[name] = (skipped[name] ?? 0) + n;
}

/** A sub-path of a Path: its points in the page's units and whether it was closed (Z). */
export interface SubPath {
  readonly pts: readonly Pt[];
  readonly closed: boolean;
}

/** The XPS mini-language's commands turned into sub-paths. Curves and arcs are sampled. */
export function parsePathData(data: string): { subpaths: SubPath[]; evenOdd: boolean; unknown: number } {
  // from WASM_MIN_PATH_CHARS (about 300 commands) dwf.wasm's flat answer is faster, first call and warm (dwfPathRoute.check.ts,
  // 2026-12-19, after the module read numbers and wrote its answer flat without a Value tree: 6,439 characters (250 commands)
  // wins by 3% on the first call, 6,988 (275) ties, 8,360 (300) wins by 21% and 9,100 (350) by 10%, 10,610 (400) by 20%,
  // 16,592 (600) by 33%; warm the module wins from 50 commands); the same subpaths either way
  if (data.length >= WASM_MIN_PATH_CHARS) {
    const r = wasm.call(3, [data]);
    if (r !== NO_WASM) return pathDataOfFlat(r as FlatPathData);
  }
  return parsePathDataTs(data);
}

/** The character count from which parsePathData goes to dwf.wasm (see there). */
export const WASM_MIN_PATH_CHARS = 8_000;

/** parsePathData in TypeScript, the same answer (dwf.wasm's operation 2 gives the same objects, as its check shows). */
export function parsePathDataTs(data: string): { subpaths: SubPath[]; evenOdd: boolean; unknown: number } {
  const out: { pts: Pt[]; closed: boolean }[] = [];
  let cur: { pts: Pt[]; closed: boolean } | null = null;
  let pos = 0;
  let cmd = "";
  let evenOdd = true;
  let unknown = 0;
  let last: Pt = { x: 0, y: 0 };
  let start: Pt = { x: 0, y: 0 };
  let lastCtrl: Pt | null = null;
  let lastCmd = "";
  const n = data.length;
  const skipWs = (): void => {
    while (pos < n && /[\s,]/.test(data[pos]!)) pos++;
  };
  // sticky: the number at pos, read in full however long it is (a window would cut a long one short)
  const numberAt = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
  const num = (): number | null => {
    skipWs();
    numberAt.lastIndex = pos;
    const m = numberAt.exec(data);
    if (!m) return null;
    pos += m[0].length;
    return Number(m[0]);
  };
  const flag = (): number | null => {
    skipWs();
    const c = data[pos];
    if (c !== "0" && c !== "1") return null;
    pos++;
    return Number(c);
  };
  const open = (p: Pt): void => {
    if (cur) out.push(cur);
    cur = { pts: [p], closed: false };
    start = p;
    last = p;
  };
  const ensure = (): void => {
    if (!cur) open(last);
  };
  const addTo = (p: Pt): void => {
    ensure();
    cur!.pts.push(p);
    last = p;
  };
  for (;;) {
    skipWs();
    if (pos >= n) break;
    const c = data[pos]!;
    if (/[A-Za-z]/.test(c)) {
      cmd = c;
      pos++;
      if (cmd === "F") {
        const f = data[pos];
        if (f === "0" || f === "1") {
          evenOdd = f === "0";
          pos++;
        } else unknown++;
        cmd = "";
        continue;
      }
    } else if (!cmd) {
      unknown++;
      break;
    }
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    const ox = rel ? last.x : 0;
    const oy = rel ? last.y : 0;
    const at = (x: number, y: number): Pt => ({ x: x + ox, y: y + oy });
    if (up === "M") {
      const x = num(), y = num();
      if (x === null || y === null) { unknown++; break; }
      open(at(x, y));
      // a moveto's further pairs are linetos
      cmd = rel ? "l" : "L";
      lastCtrl = null;
      lastCmd = "M";
    } else if (up === "L") {
      const x = num(), y = num();
      if (x === null || y === null) { unknown++; break; }
      addTo(at(x, y));
      lastCtrl = null;
      lastCmd = "L";
    } else if (up === "H") {
      const x = num();
      if (x === null) { unknown++; break; }
      addTo({ x: x + ox, y: last.y });
      lastCtrl = null;
      lastCmd = "H";
    } else if (up === "V") {
      const y = num();
      if (y === null) { unknown++; break; }
      addTo({ x: last.x, y: y + oy });
      lastCtrl = null;
      lastCmd = "V";
    } else if (up === "C" || up === "Q" || up === "S" || up === "T") {
      const arity = up === "C" ? 6 : 4;
      const v: number[] = [];
      for (let i = 0; i < arity; i++) {
        const x = num();
        if (x === null) break;
        v.push(x);
      }
      if (v.length !== arity) { unknown++; break; }
      const p0 = last;
      let c1: Pt;
      let c2: Pt | null = null;
      let end: Pt;
      if (up === "C") {
        c1 = at(v[0]!, v[1]!);
        c2 = at(v[2]!, v[3]!);
        end = at(v[4]!, v[5]!);
      } else if (up === "S") {
        c1 = lastCmd === "C" || lastCmd === "S" ? { x: 2 * p0.x - lastCtrl!.x, y: 2 * p0.y - lastCtrl!.y } : p0;
        c2 = at(v[0]!, v[1]!);
        end = at(v[2]!, v[3]!);
      } else {
        c1 = at(v[0]!, v[1]!);
        end = at(v[2]!, v[3]!);
      }
      ensure();
      for (let k = 1; k <= 12; k++) {
        const t = k / 12;
        const mt = 1 - t;
        const pt: Pt = c2
          ? {
              x: mt ** 3 * p0.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t ** 3 * end.x,
              y: mt ** 3 * p0.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t ** 3 * end.y,
            }
          : {
              x: mt * mt * p0.x + 2 * mt * t * c1.x + t * t * end.x,
              y: mt * mt * p0.y + 2 * mt * t * c1.y + t * t * end.y,
            };
        cur!.pts.push(pt);
      }
      last = end;
      lastCtrl = c2 ?? c1;
      lastCmd = up;
    } else if (up === "A") {
      const rx0 = num(), ry0 = num(), rot = num();
      const large = flag(), sweep = flag();
      const x = num(), y = num();
      if ([rx0, ry0, rot, large, sweep, x, y].some((v) => v === null)) { unknown++; break; }
      const end = at(x!, y!);
      ensure();
      for (const p of arcPoints(last, end, Math.abs(rx0!), Math.abs(ry0!), rot!, large === 1, sweep === 1)) cur!.pts.push(p);
      last = end;
      lastCtrl = null;
      lastCmd = "A";
    } else if (up === "Z") {
      // the current sub-path, read through a type that TypeScript does not narrow to null (open() and addTo() set it)
      const open1 = cur as { pts: Pt[]; closed: boolean } | null;
      if (open1) {
        open1.closed = true;
        last = start;
        out.push(open1);
        cur = null;
      }
      cmd = "";
      lastCmd = "Z";
    } else {
      unknown++;
      break;
    }
  }
  if (cur) out.push(cur);
  return { subpaths: out.filter((s) => s.pts.length >= 2), evenOdd, unknown };
}

/** An SVG-style elliptical arc sampled as points after `from`, ending at `to` (the endpoint parameterisation of ECMA-388 and SVG F.6). */
function arcPoints(from: Pt, to: Pt, rx0: number, ry0: number, angleDeg: number, large: boolean, sweep: boolean): Pt[] {
  if (rx0 === 0 || ry0 === 0 || (from.x === to.x && from.y === to.y)) return [to];
  const phi = (angleDeg * Math.PI) / 180;
  const cp = Math.cos(phi), sp = Math.sin(phi);
  const dx = (from.x - to.x) / 2, dy = (from.y - to.y) / 2;
  const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
  let rx = rx0, ry = ry0;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const coef = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cx1 = (coef * rx * y1) / ry;
  const cy1 = (coef * -ry * x1) / rx;
  const cx = cp * cx1 - sp * cy1 + (from.x + to.x) / 2;
  const cy = sp * cx1 + cp * cy1 + (from.y + to.y) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number): number => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  // one point per couple of units of radius, at least 4 and at most 256 a quarter turn, so a huge radius can't flood memory
  const steps = Math.min(1024, Math.max(4, Math.ceil((Math.abs(dt) * Math.min(Math.max(rx, ry), 1e6)) / 2)));
  const pts: Pt[] = [];
  for (let k = 1; k <= steps; k++) {
    const t = t1 + (dt * k) / steps;
    const x = rx * Math.cos(t), y = ry * Math.sin(t);
    pts.push({ x: cp * x - sp * y + cx, y: sp * x + cp * y + cy });
  }
  pts[pts.length - 1] = to;
  return pts;
}

/** An XPS colour (#AARRGGBB or sc#AARRGGBB-less forms): its 0xRRGGBB and its opacity, or null when it is not a plain colour. */
export function xpsColor(value: string | undefined): { color: number; opacity: number } | null {
  if (!value) return null;
  const m = /^#([0-9a-fA-F]{8}|[0-9a-fA-F]{6})$/.exec(value.trim());
  if (!m) return null;
  const hex = m[1]!;
  const alpha = hex.length === 8 ? parseInt(hex.slice(0, 2), 16) / 255 : 1;
  const rgb = parseInt(hex.slice(hex.length - 6), 16);
  return { color: rgb, opacity: alpha };
}

/** Matrix of a RenderTransform value ("a,b,c,d,e,f") or a MatrixTransform's Matrix, or null when it does not parse. */
export function parseMatrix(value: string | undefined): Affine | null {
  if (!value) return null;
  const v = value.split(/[\s,]+/).filter(Boolean).map(Number);
  if (v.length !== 6 || v.some((n) => !Number.isFinite(n))) return null;
  return v as unknown as Affine;
}

/** The property child of an element (Canvas.RenderTransform, Path.Fill and the like), by its local name. */
function propertyChild(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((c) => c.name === name || c.name.endsWith(`.${name}`));
}

/** The map of an element's own transform: its RenderTransform attribute, or a MatrixTransform property child. */
function renderTransform(node: XmlNode): Affine {
  const attr = parseMatrix(node.attrs["RenderTransform"]);
  if (attr) return attr;
  const prop = propertyChild(node, "RenderTransform");
  const mt = prop?.children.find((c) => c.name.endsWith("MatrixTransform"));
  return parseMatrix(mt?.attrs["Matrix"]) ?? IDENTITY_AFFINE;
}

/** Where a page's text and paths go: its map to millimetres with the sheet's centre at 0, 0, and what it left out. */
export interface XpsPageOut {
  readonly entities: DxfEntity[];
  readonly skipped: Skipped;
  /** the number of Path and Glyphs elements read */
  readonly paths: number;
  readonly glyphs: number;
}

/**
 * How deeply Canvas and unknown elements may nest. A subtree nested past it is skipped and counted, not read:
 * real pages nest a few levels, and a page nested thousands deep would overrun the stack. Rust's xps.rs has the same cap.
 */
export const MAX_XPS_DEPTH = 64;

/**
 * Reads one FixedPage. `base` maps the page's XPS units to millimetres with the sheet's centre at 0, 0 and Y up; each
 * element's own transform and its Canvas.Left and Canvas.Top are composed on top of it.
 */
export function readXpsPage(page: XmlNode, base: Affine, layer: string): XpsPageOut {
  const entities: DxfEntity[] = [];
  const skipped: Skipped = {};
  let paths = 0;
  let glyphs = 0;
  const visit = (node: XmlNode, m: Affine, depth: number): void => {
    if (depth > MAX_XPS_DEPTH) {
      count(skipped, "XPS element nested too deep");
      return;
    }
    for (const child of node.children) {
      if (child.name.includes(".")) {
        // a property element (Canvas.RenderTransform, Path.Fill): its element is handled by its parent
        continue;
      }
      const local = mulAffine(m, mulAffine(translateOf(child), renderTransform(child)));
      if (child.name === "Canvas") {
        visit(child, local, depth + 1);
      } else if (child.name === "Path") {
        paths++;
        drawPath(child, local, entities, skipped, layer);
      } else if (child.name === "Glyphs") {
        glyphs++;
        drawGlyphs(child, local, entities, skipped, layer);
      } else {
        count(skipped, `XPS ${child.name} element`);
        visit(child, local, depth + 1);
      }
    }
  };
  // the page itself: a FixedPage holds its Canvas (and any property children it has, not used here)
  visit(page, base, 0);
  return { entities, skipped, paths, glyphs };
}

/** A Canvas's Canvas.Left and Canvas.Top as a translation (XPS lays a child at its offset after its own transform). */
function translateOf(node: XmlNode): Affine {
  const x = Number(node.attrs["Canvas.Left"] ?? 0);
  const y = Number(node.attrs["Canvas.Top"] ?? 0);
  return [1, 0, 0, 1, Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0];
}

function drawPath(node: XmlNode, m: Affine, out: DxfEntity[], skipped: Skipped, layer: string): void {
  const data = node.attrs["Data"] ?? propertyText(node, "Path.Data");
  if (!data) {
    count(skipped, "Path without Data");
    return;
  }
  const parsed = parsePathData(data);
  if (parsed.unknown) count(skipped, "Path data not read", parsed.unknown);
  const scale = affineScale(m);
  const mapped = parsed.subpaths.map((s) => ({ pts: s.pts.map((p) => applyAffine(m, p)), closed: s.closed }));
  const fill = xpsColor(node.attrs["Fill"]);
  const stroke = xpsColor(node.attrs["Stroke"]);
  const fillBrush = propertyChild(node, "Fill");
  if (fillBrush && !fill) count(skipped, "Path.Fill brush other than a solid colour");
  if (fill && fill.opacity > 0 && mapped.length) {
    const style = styleOf(fill.color, fill.opacity, null);
    out.push({ type: "HATCH", layer, style, shape: { kind: "fill", rings: mapped.map((s) => s.pts) } as DxfShape });
  }
  if (stroke && stroke.opacity > 0) {
    const thickness = Number(node.attrs["StrokeThickness"] ?? 1);
    const weight = (Number.isFinite(thickness) ? thickness : 1) * scale;
    const style = styleOf(stroke.color, stroke.opacity, weight);
    for (const s of mapped) {
      out.push({ type: "LWPOLYLINE", layer, style, shape: { kind: "polyline", points: s.pts, closed: s.closed } });
    }
  }
  if (!fill && !stroke) count(skipped, "Path with no solid fill or stroke (not drawn)");
}

/** A Path's own property text (Path.Data as a child element), or undefined. */
function propertyText(node: XmlNode, name: string): string | undefined {
  const prop = node.children.find((c) => c.name === name);
  return prop?.attrs["Data"] ?? prop?.text?.trim() ?? undefined;
}

function drawGlyphs(node: XmlNode, m: Affine, out: DxfEntity[], skipped: Skipped, layer: string): void {
  const text = node.attrs["UnicodeString"] ?? "";
  if (!text.trim()) return;
  const ox = Number(node.attrs["OriginX"] ?? 0);
  const oy = Number(node.attrs["OriginY"] ?? 0);
  const em = Number(node.attrs["FontRenderingEmSize"] ?? 12);
  const scale = affineScale(m);
  const at = applyAffine(m, { x: Number.isFinite(ox) ? ox : 0, y: Number.isFinite(oy) ? oy : 0 });
  const fill = xpsColor(node.attrs["Fill"]) ?? { color: 0, opacity: 1 };
  // the baseline's direction on the sheet: the angle of the map's x axis, counter-clockwise from +x
  const rotation = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  // a DXF text height is the cap height, about 0.72 of the em (packages/dxf/src/read.ts keeps the same ratio the other way)
  const height = (Number.isFinite(em) ? em : 12) * scale * 0.72;
  const style = styleOf(fill.color, fill.opacity, null);
  if (node.attrs["Indices"]) count(skipped, "Glyphs Indices not used (text taken from UnicodeString)");
  if (node.attrs["FontUri"]) count(skipped, "Glyphs font not used (drawn in the default font)");
  out.push({
    type: "TEXT",
    layer,
    style,
    shape: { kind: "text", at, text, height, rotation, hAlign: 1, vAlign: 2 },
  });
}

/** A style with a colour, its opacity when it is not opaque, and a weight in millimetres (null for the drawing's default). */
export function styleOf(color: number, opacity: number, weight: number | null): DxfStyle {
  return opacity < 1 ? { color, weight, lineType: null, opacity } : { color, weight, lineType: null };
}
