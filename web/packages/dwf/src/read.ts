// DWF and DWFx sheets, the reading side (no DOM). A DWF 6 file is a text header "(DWF V06.00)" and then a
// ZIP package whose manifest.xml lists its sections; each ePlot section is a 2D sheet whose drawing is a W2D
// stream (dwfW2d.ts) and whose descriptor.xml gives the paper and the map from the stream to the paper. A DWFx
// file is an Open Packaging Conventions ZIP whose pages are XPS FixedPages (dwfXps.ts), in 1/96 inch. Every
// page becomes a sheet (a layout) of a DxfDrawing, in millimetres with the sheet's centre at 0, 0, so the
// import (dxfImport.ts) places it like a DXF's paper space. The package reading follows flyfish-dev/dwf-viewer
// (AGPL-3.0, the same licence as Rodeo): its manifest and descriptor handling in src/format/dwf.ts and
// src/format/dwfx.ts, and its W2D and XPS readers. Older DWF files (V05.50 and before, ASCII) are refused by
// their version.
//
// Not read: 3D sections (eModel: W3D and HSF streams) are detected and counted; markup (redline) resources are
// counted; a W2D stream with a textual (non-Autodesk) body is counted as not read.

import type { Pt } from "@rodeo.build/vwx/types";
import type { DxfDrawing, DxfEntity, DxfLayout, DxfShape } from "@rodeo.build/dxf/read";
import { readW2d } from "./dwfW2d.ts";
import { count, readXpsPage, type Affine, type Skipped } from "./dwfXps.ts";
import { unzip } from "@rodeo.build/codecs";
import { parseXml, type XmlNode } from "@rodeo.build/codecs";

const MM_PER_INCH = 25.4;
/** An ePlot's W2D units are 1/1200 inch when its descriptor gives no transform (the sample's own transform is that scale). */
const MM_PER_W2D_DEFAULT = MM_PER_INCH / 1200;
/** An XPS unit is 1/96 inch. */
const MM_PER_XPS = MM_PER_INCH / 96;

export type DwfFormat = "dwf6" | "dwfx" | "dwf-zip";

/** One page (sheet) of the file as it was read. Its entities are in millimetres with the sheet's centre at 0, 0, Y up. */
export interface DwfPage {
  readonly title: string;
  /** what the page's drawing is: a W2D stream or an XPS FixedPage */
  readonly kind: "w2d" | "xps";
  /** the package path of the page's drawing */
  readonly source: string;
  /** the sheet in millimetres */
  readonly width: number;
  readonly height: number;
  readonly entities: DxfEntity[];
  readonly skipped: Skipped;
  /** the W2D's layer names, when it declares any (the page's layer name otherwise) */
  readonly layerNames: readonly string[];
  /** the W2D stream's revision, or "" for an XPS page */
  readonly revision: string;
  /** the W2D opcodes read, by key (see dwfW2d.ts); empty for an XPS page */
  readonly opcodes: Readonly<Record<string, number>>;
  /** why the walk stopped early, when it did */
  readonly stopReason?: string;
}

/** What a DWF or DWFx file holds, as read: its format and version, its pages, and what was left out. */
export interface DwfRead {
  readonly format: DwfFormat;
  /** the DWF revision from the header or the manifest's DwfToolkitVersion, such as "06.00"; "" when none is given */
  readonly version: string;
  readonly pages: readonly DwfPage[];
  /** 3D sections (eModel) detected and not read */
  readonly threeD: number;
  /** what was left out of the pages and the package, by name */
  readonly skipped: Skipped;
  /** the notes a user should see (for example, the descriptor's missing transform) */
  readonly notes: readonly string[];
}

interface Resource {
  readonly role: string;
  readonly href: string;
  readonly mime: string;
}

interface Section {
  readonly type: string;
  readonly name: string;
  readonly title: string;
  readonly resources: readonly Resource[];
}

/**
 * Reads a DWF or DWFx file's pages. A file that is not a DWF, a DWF older than revision 6, or a package with no sheet
 * at all (only 3D) is refused with an Error that says why; a file whose records run past its end is refused as damaged.
 */
export function readDwf(bytes: Uint8Array): DwfRead {
  try {
    return readDwfFile(bytes);
  } catch (e) {
    if (e instanceof RangeError && /outside the bounds/.test(e.message)) throw new Error("this DWF is damaged: its data runs past its end");
    throw e;
  }
}

function readDwfFile(bytes: Uint8Array): DwfRead {
  const header = /^\(DWF V(\d+)\.(\d+)\)/.exec(asciiHead(bytes));
  let zipStart = 0;
  let version = "";
  let format: DwfFormat = "dwf-zip";
  if (header) {
    const major = Number(header[1]);
    if (major < 6) {
      throw new Error(`this is a DWF ${header[1]}.${header[2]} file (DWF V${header[1]}.${header[2]}), an older text DWF; only DWF 6 and DWFx are read`);
    }
    version = `${header[1]}.${header[2]}`;
    format = "dwf6";
    zipStart = indexOfBytes(bytes, [0x50, 0x4b, 0x03, 0x04], header[0].length);
    if (zipStart < 0) throw new Error("this DWF has no package after its header: the ZIP is missing");
  } else if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    throw new Error("it isn't a DWF or DWFx file: no DWF header and no package");
  }
  // a DWF 6 package's offsets count from the file's start (Autodesk's own) or from its ZIP's start (after the header)
  const zip = unzip(bytes.subarray(zipBase(bytes)));
  const files = new Map<string, () => Uint8Array>();
  for (const [name, read] of zip) files.set(normalize(name), read);
  if (format !== "dwf6" && (files.has("[Content_Types].xml") || files.has("_rels/.rels") || [...files.keys()].some((k) => /\.fpage$/i.test(k)))) {
    format = "dwfx";
  }
  const notes: string[] = [];
  const skipped: Skipped = {};
  const read = (path: string): Uint8Array | undefined => files.get(path)?.();
  const text = (path: string): string | undefined => {
    const b = read(path);
    return b ? new TextDecoder("utf-8").decode(b) : undefined;
  };
  const pages: DwfPage[] = [];
  let threeD = 0;

  if (format === "dwfx") {
    const manifests = [...files.keys()].filter((k) => /(^|\/)manifest\.xml$/i.test(k));
    const sections: Section[] = [];
    for (const m of manifests) {
      const xml = text(m);
      if (xml) sections.push(...sectionsOf(parseXml(xml)));
    }
    const eplot = sections.filter((s) => /ePlot/i.test(s.type));
    threeD += sections.filter((s) => /eModel/i.test(s.type)).length;
    const fdseq = [...files.keys()].find((k) => /(^|\/)FixedDocumentSequence\.fdseq$/i.test(k));
    const fpages: { path: string; title: string }[] = [];
    if (eplot.length) {
      for (const s of eplot) {
        const r = s.resources.find((x) => /2d streaming graphics/i.test(x.role)) ?? s.resources.find((x) => /\.fpage$/i.test(x.href));
        if (r && /\.fpage$/i.test(r.href)) fpages.push({ path: normalize(r.href), title: s.title || basename(r.href) });
      }
    } else if (fdseq) {
      const seq = parseXml(text(fdseq) ?? "");
      for (const ref of descendantsNamed(seq, "DocumentReference")) {
        const fdoc = resolve(fdseq, ref.attrs["Source"] ?? "");
        const doc = text(fdoc);
        if (!doc) continue;
        for (const pc of descendantsNamed(parseXml(doc), "PageContent")) {
          const path = resolve(fdoc, pc.attrs["Source"] ?? "");
          fpages.push({ path, title: `Page ${fpages.length + 1}` });
        }
      }
    } else {
      for (const k of files.keys()) if (/\.fpage$/i.test(k)) fpages.push({ path: k, title: `Page ${fpages.length + 1}` });
    }
    for (const fp of fpages) {
      const xml = text(fp.path);
      if (!xml) {
        count(skipped, "XPS page missing from the package");
        continue;
      }
      pages.push(xpsPage(parseXml(xml), fp.path, fp.title));
    }
  } else {
    const manifestPath = [...files.keys()].find((k) => /(^|\/)manifest\.xml$/i.test(k));
    const manifest = manifestPath ? parseXml(text(manifestPath) ?? "") : undefined;
    if (!manifest) throw new Error("this DWF has no manifest.xml: its sections can't be found");
    const toolkit = propertyOf(manifest, "DwfToolkitVersion");
    if (format === "dwf6" && toolkit) notes.push(`written by DWF Toolkit ${toolkit}`);
    const sections = sectionsOf(manifest);
    for (const s of sections) {
      if (/eModel/i.test(s.type) || s.resources.some((r) => /3d streaming graphics/i.test(r.role))) {
        threeD++;
        continue;
      }
      const w2d = s.resources.find((r) => /2d streaming graphics/i.test(r.role)) ?? s.resources.find((r) => /graphics/i.test(r.role) && /\.w2d$/i.test(r.href)) ?? s.resources.find((r) => /\.w2d$/i.test(r.href));
      const markup = s.resources.filter((r) => /markup/i.test(r.role));
      if (markup.length) count(skipped, "markup resource (redline, not drawn)", markup.length);
      if (!w2d) {
        // the global section (ePlotGlobal) holds the plot's shared resources, not a sheet
        count(skipped, /ePlotGlobal/i.test(s.type) ? "ePlot global section (no sheet)" : "section with no 2D drawing");
        continue;
      }
      const stream = read(normalize(w2d.href));
      if (!stream) {
        count(skipped, "W2D missing from the package");
        continue;
      }
      const descriptor = text(normalize(`${s.name}/descriptor.xml`)) ?? text(descriptorPathOf(w2d.href));
      pages.push(w2dPage(stream, normalize(w2d.href), s.title || basename(w2d.href), descriptor ? parseXml(descriptor) : undefined, notes));
    }
  }

  for (const p of pages) for (const [k, v] of Object.entries(p.skipped)) count(skipped, k, v);
  if (threeD) count(skipped, "3D DWF section (not read)", threeD);
  if (pages.length === 0) {
    throw new Error(
      threeD > 0
        ? "this DWF holds only 3D sections (W3D or HSF), which Rodeo does not read yet, and no 2D sheet"
        : "this DWF has no 2D sheet Rodeo can read",
    );
  }
  return { format, version, pages, threeD, skipped, notes };
}

/**
 * Reads a DWF or DWFx and makes its pages a DxfDrawing. In "sheets" mode (the import) each page is a layout (a sheet) and the
 * model is empty; in "model" mode (the converter, which places no layouts) the first page's entities are the model.
 */
export function parseDwf(bytes: Uint8Array, mode: "sheets" | "model" = "sheets"): DxfDrawing {
  return dwfDrawing(readDwf(bytes), mode);
}

/** A DWF already read as a drawing: each page a sheet (layout), or, for "model", the first page alone in model space. */
export function dwfDrawing(r: DwfRead, mode: "sheets" | "model" = "sheets"): DxfDrawing {
  if (mode === "model") {
    return {
      entities: [...(r.pages[0]?.entities ?? [])],
      meshes: [],
      solids: [],
      skipped: r.skipped,
      mmPerUnit: 1,
      hiddenLayers: new Set<string>(),
      xrefs: [],
    };
  }
  const layouts: DxfLayout[] = r.pages.map((p) => ({
    name: p.title,
    width: p.width,
    height: p.height,
    paper: {
      entities: [...p.entities],
      meshes: [],
      solids: [],
      skipped: p.skipped,
      mmPerUnit: 1,
      hiddenLayers: new Set<string>(),
      xrefs: [],
    },
    viewports: [],
  }));
  return {
    entities: [],
    meshes: [],
    solids: [],
    skipped: r.skipped,
    mmPerUnit: 1,
    hiddenLayers: new Set<string>(),
    xrefs: [],
    layouts,
  };
}

/** The sections of a DWF 6 manifest (or a DWFx one): each with its type, name, title and resources (role, href, mime). */
function sectionsOf(manifest: XmlNode): Section[] {
  const out: Section[] = [];
  for (const node of descendantsOf(manifest)) {
    if (localName(node.name) !== "Section") continue;
    const resources: Resource[] = [];
    for (const r of descendantsOf(node)) {
      if (localName(r.name) !== "Resource" && !/Resource$/.test(localName(r.name))) continue;
      const href = normalize(attrOf(r, "href"));
      if (!href) continue;
      resources.push({ role: attrOf(r, "role"), href, mime: attrOf(r, "mime") });
    }
    out.push({ type: attrOf(node, "type"), name: normalize(attrOf(node, "name")), title: attrOf(node, "title"), resources });
  }
  return out;
}

/** The value of a DWF manifest's Property element by its name, or undefined. */
function propertyOf(manifest: XmlNode, name: string): string | undefined {
  for (const p of descendantsOf(manifest)) {
    if (localName(p.name) === "Property" && attrOf(p, "name") === name) return attrOf(p, "value") || undefined;
  }
  return undefined;
}

/** A DWF 6 ePlot section's descriptor, found beside its W2D (the folder's descriptor.xml). */
function descriptorPathOf(w2dHref: string): string {
  const i = w2dHref.lastIndexOf("/");
  return i >= 0 ? `${w2dHref.slice(0, i)}/descriptor.xml` : "descriptor.xml";
}

/**
 * A DWF 6 ePlot page: its W2D read through the descriptor's map (the W2D units to inches on the paper, then to millimetres),
 * with the paper's size from the descriptor's Paper element. Without a descriptor the W2D's own unit is taken as 1/1200 inch
 * and the sheet is the drawing's extent.
 */
function w2dPage(stream: Uint8Array, source: string, title: string, descriptor: XmlNode | undefined, notes: string[]): DwfPage {
  const head = asciiHead(stream);
  if (!head.startsWith("(W2D")) {
    const skipped: Skipped = {};
    count(skipped, "textual W2D (not Autodesk's binary form, not read)");
    return { title, kind: "w2d", source, width: 0, height: 0, entities: [], skipped, layerNames: [], revision: "", opcodes: {} };
  }
  let base: Affine = [MM_PER_W2D_DEFAULT, 0, 0, MM_PER_W2D_DEFAULT, 0, 0];
  let width = 0;
  let height = 0;
  let hasSheet = false;
  if (descriptor) {
    const paper = descendantsOf(descriptor).find((n) => localName(n.name) === "Paper");
    const graphic = descendantsOf(descriptor).find((n) => localName(n.name) === "GraphicResource" && normalize(attrOf(n, "href")) === source);
    const unit = attrOf(paper, "units") === "mm" ? 1 : MM_PER_INCH;
    const pw = Number(attrOf(paper, "width")), ph = Number(attrOf(paper, "height"));
    if (paper && Number.isFinite(pw) && Number.isFinite(ph) && pw > 0 && ph > 0) {
      width = pw * unit;
      height = ph * unit;
      hasSheet = true;
    }
    const t = numbersIn(attrOf(graphic, "transform"));
    if (t.length === 16) {
      // the sixteen numbers of a DWF matrix, row by row: the scales are the diagonal's first and second, the offsets the last row's
      base = [t[0]! * unit, 0, 0, t[5]! * unit, t[12]! * unit, t[13]! * unit];
    } else {
      notes.push(`${title}: the descriptor gives no transform for the drawing; its units are taken as 1/1200 inch`);
    }
  }
  const r = readW2d(stream, base);
  if (!hasSheet) {
    const b = boundsOf(r.entities);
    width = b ? b.maxX - b.minX : 0;
    height = b ? b.maxY - b.minY : 0;
  }
  const dx = -width / 2, dy = -height / 2;
  const entities = r.entities.map((e) => moved(e, dx, dy));
  const skipped: Skipped = { ...r.skipped };
  if (r.stopReason) count(skipped, "W2D stream stopped early");
  return {
    title,
    kind: "w2d",
    source,
    width,
    height,
    entities,
    skipped,
    layerNames: r.layerNames,
    revision: r.revision,
    opcodes: r.byOpcode,
    stopReason: r.stopReason,
  };
}

/** A DWFx page: its XPS FixedPage in 1/96 inch, Y down, mapped to millimetres with Y up and the sheet's centre at 0, 0. */
function xpsPage(root: XmlNode, source: string, title: string): DwfPage {
  const width = Number(root.attrs["Width"]) * MM_PER_XPS;
  const height = Number(root.attrs["Height"]) * MM_PER_XPS;
  const w = Number.isFinite(width) && width > 0 ? width : 1000 * MM_PER_XPS;
  const h = Number.isFinite(height) && height > 0 ? height : 1000 * MM_PER_XPS;
  const base: Affine = [MM_PER_XPS, 0, 0, -MM_PER_XPS, 0, h];
  const out = readXpsPage(root, base, title);
  const entities = out.entities.map((e) => moved(e, -w / 2, -h / 2));
  return { title, kind: "xps", source, width: w, height: h, entities, skipped: out.skipped, layerNames: [], revision: "", opcodes: {} };
}

/** Each element of the tree, depth first, the root included. */
function descendantsOf(node: XmlNode): XmlNode[] {
  const out: XmlNode[] = [];
  const todo: XmlNode[] = [node];
  for (let next = todo.pop(); next; next = todo.pop()) {
    out.push(next);
    for (let i = next.children.length - 1; i >= 0; i--) todo.push(next.children[i]!);
  }
  return out;
}

function descendantsNamed(node: XmlNode, name: string): XmlNode[] {
  return descendantsOf(node).filter((n) => localName(n.name) === name);
}

/** An element's attribute by name, with or without its namespace prefix (dwf:href, ePlot:width and href are the same). */
function attrOf(node: XmlNode | undefined, name: string): string {
  if (!node) return "";
  const direct = node.attrs[name];
  if (direct !== undefined) return direct;
  for (const k of Object.keys(node.attrs)) if (localName(k) === name) return node.attrs[k] ?? "";
  return "";
}

function localName(name: string): string {
  const i = name.indexOf(":");
  return i >= 0 ? name.slice(i + 1) : name;
}

/** Package path form: forward slashes (DWF 6 packages write backslashes), no leading "./" or "/", and no "?query" (DWFx hrefs carry one). */
function normalize(path: string): string {
  return path.replace(/[?#].*$/, "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\//, "");
}

function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}

/** A path relative to the file that names it (the way OPC and DWFx refer to parts), resolved against that file's folder. */
function resolve(fromFile: string, rel: string): string {
  if (/^\//.test(rel)) return normalize(rel);
  const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
  const parts = (dir ? `${dir}/${rel}` : rel).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.join("/");
}

function numbersIn(s: string): number[] {
  return (s.match(/[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number).filter(Number.isFinite);
}

/** Moves every point of an entity by (dx, dy): its points, rings, text origin and arc centre. */
function moved(e: DxfEntity, dx: number, dy: number): DxfEntity {
  const s = e.shape;
  const m = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
  let shape: DxfShape;
  switch (s.kind) {
    case "point":
      shape = { ...s, at: m(s.at) };
      break;
    case "line":
      shape = { ...s, a: m(s.a), b: m(s.b) };
      break;
    case "polyline":
      shape = { ...s, points: s.points.map(m) };
      break;
    case "arc":
      shape = { ...s, center: m(s.center) };
      break;
    case "text":
      shape = { ...s, at: m(s.at) };
      break;
    case "fill":
      shape = { kind: "fill", rings: s.rings.map((r) => r.map(m)) };
      break;
    case "strokes":
      shape = { kind: "strokes", segments: s.segments.map(([a, b]) => [m(a), m(b)] as const) };
      break;
    default:
      shape = s;
  }
  return { ...e, shape };
}

function boundsOf(entities: readonly DxfEntity[]): { minX: number; minY: number; maxX: number; maxY: number } | undefined {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (p: Pt): void => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  };
  for (const e of entities) {
    const s = e.shape;
    if (s.kind === "polyline") s.points.forEach(add);
    else if (s.kind === "fill") s.rings.forEach((r) => r.forEach(add));
    else if (s.kind === "text") add(s.at);
    else if (s.kind === "arc") {
      add({ x: s.center.x - s.radius, y: s.center.y - s.radius });
      add({ x: s.center.x + s.radius, y: s.center.y + s.radius });
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : undefined;
}

function asciiHead(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < Math.min(bytes.length, 64); i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

/**
 * Where a ZIP's offsets start: the file's start offsets are written from the file's first byte, so the ZIP begins where the
 * central directory's offsets say it would, which is the number of bytes before the archive (the header of a DWF 6 file).
 */
function zipBase(bytes: Uint8Array): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let e = bytes.length - 22; e >= Math.max(0, bytes.length - 22 - 0xffff); e--) {
    if (v.getUint32(e, true) !== 0x06054b50) continue;
    const cdSize = v.getUint32(e + 12, true);
    const cdOffset = v.getUint32(e + 16, true);
    const base = e - cdSize - cdOffset;
    return base > 0 && base < bytes.length ? base : 0;
  }
  return 0;
}

function indexOfBytes(bytes: Uint8Array, pat: number[], from: number): number {
  outer: for (let i = from; i + pat.length <= bytes.length; i++) {
    for (let j = 0; j < pat.length; j++) if (bytes[i + j] !== pat[j]) continue outer;
    return i;
  }
  return -1;
}

