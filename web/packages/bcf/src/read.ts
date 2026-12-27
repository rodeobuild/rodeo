// BCF (BIM Collaboration Format, buildingSMART), the reading side. A .bcf or .bcfzip is a zip of topic
// folders: each folder's markup.bcf holds one issue (its title, status, comments and viewpoints), and its
// viewpoint files (.bcfv) hold a camera, which components are selected, shown, coloured and cut, the lines
// and clipping planes drawn with it, and a snapshot picture beside. The root holds bcf.version and
// project.bcfp. readBcf returns the issues as data; it draws nothing.
//
// The three versions lay the same things out differently, and this reader takes each as it comes. 2.0
// writes each component's selected, visible and colour as attributes on the Component element itself. 2.1
// and 3.0 group them under Selection, Visibility (with DefaultVisibility and Exceptions) and Coloring.
// 2.0 and 2.1 keep comments and viewpoints beside the Topic element; 3.0 moves them inside Topic, and wraps
// labels and references in their own elements. Test files also differ from their schemas in small ways
// (a 2.0 file names DocumentReferences where the 2.1 schema says DocumentReference), so every name is
// matched without regard to case and the reader looks for each element where it can be.
//
// Coordinates stay as the file gives them: metres, in the IFC model's frame, z up. Element and attribute
// names are matched without regard to case. What the reader does not use is counted in `skipped`.

import { parseXml, type XmlNode } from "@rodeo.build/codecs";
import { unzip } from "@rodeo.build/codecs";
import { decodeLatin1, decodeText } from "@rodeo.build/format";

export type Vec3 = [number, number, number];

export interface BcfCamera {
  kind: "perspective" | "orthogonal";
  position: Vec3;
  direction: Vec3;
  up: Vec3;
  /** the vertical field of view, degrees (perspective only) */
  fieldOfView?: number;
  /** the view's visible vertical size, metres (orthogonal only) */
  viewToWorldScale?: number;
  /** the view's width over its height */
  aspectRatio?: number;
}

export interface BcfVisibility {
  defaultVisible: boolean;
  /** the IfcGuids that differ from the default */
  exceptions: string[];
}

export interface BcfColoring {
  /** the colour as the file writes it, hex RRGGBB or AARRGGBB */
  color: string;
  guids: string[];
}

export interface BcfClippingPlane {
  location: Vec3;
  direction: Vec3;
}

export interface BcfComment {
  guid: string;
  date?: string;
  author?: string;
  text: string;
  viewpointGuid?: string;
  modifiedDate?: string;
  modifiedAuthor?: string;
  /** 2.0's Status ("Error", "Warning", "Info", "Unknown") and VerbalStatus, as written */
  status?: string;
  verbalStatus?: string;
  /** the Guid of the comment this one answers (2.0's ReplyToComment) */
  replyTo?: string;
}

/** A model the topic was raised on (the markup's Header > File; 3.0 wraps them in Files). */
export interface BcfModelFile {
  filename?: string;
  date?: string;
  /** where the model is: a URL, or a path relative to the topic's folder */
  reference?: string;
  /** the GlobalIds of the model's IfcProject and of the spatial element the topic is in */
  ifcProject?: string;
  ifcSpatialStructureElement?: string;
  isExternal: boolean;
  /** the model's entry in the zip, when the BCF carries the model itself, and a reader for its bytes (inflated only when asked) */
  inZip?: { path: string; read: () => Uint8Array };
}

/** A BIM snippet (2.0, 2.1): a piece of model data in another schema, kept in the zip or at a URL. */
export interface BcfSnippet {
  /** SnippetType as written: "JSON", "IFC2X3", "PDF"… */
  type?: string;
  isExternal: boolean;
  reference: string;
  referenceSchema?: string;
  /** the snippet as text, when the zip holds it */
  text?: string;
}

/**
 * A document the topic refers to: a URL (3.0 Url, or 2.x ReferencedDocument when external), or a file in the
 * zip (2.x ReferencedDocument as a path from the topic's folder, 3.0 DocumentGuid through documents.xml).
 */
export interface BcfDocument {
  guid?: string;
  url?: string;
  documentGuid?: string;
  description?: string;
  /** the file's name and bytes, when the zip holds it */
  file?: { name: string; bytes: Uint8Array };
}

export interface BcfViewpoint {
  guid: string;
  index?: number;
  camera?: BcfCamera;
  selected: string[];
  visibility?: BcfVisibility;
  colorings: BcfColoring[];
  lines: [Vec3, Vec3][];
  clippingPlanes: BcfClippingPlane[];
  snapshot?: { name: string; bytes: Uint8Array };
}

export interface BcfTopic {
  guid: string;
  title: string;
  type?: string;
  status?: string;
  priority?: string;
  labels: string[];
  creationDate?: string;
  creationAuthor?: string;
  modifiedDate?: string;
  assignedTo?: string;
  dueDate?: string;
  description?: string;
  referenceLinks: string[];
  comments: BcfComment[];
  viewpoints: BcfViewpoint[];
  modifiedAuthor?: string;
  stage?: string;
  /** the topic's Index (an ordering number some programs write; deprecated in 3.0) */
  index?: number;
  /** the models the topic was raised on */
  files: BcfModelFile[];
  bimSnippet?: BcfSnippet;
  documents: BcfDocument[];
  /** the Guids of the topics this one is related to (they may be in this file or not) */
  relatedTopics: string[];
}

export interface BcfFile {
  version: "2.0" | "2.1" | "3.0" | string;
  project?: { id: string; name?: string };
  topics: BcfTopic[];
  /** what the file holds that the reader does not use, counted by its name */
  skipped: Record<string, number>;
  warnings?: string[];
}

/** The part of a folder name after the last slash, or the whole name when there is no slash. */
function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The folder part of a path ("" at the root). */
function folderOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at < 0 ? "" : path.slice(0, at);
}

/** An element's name without its namespace prefix. */
function local(name: string): string {
  return name.slice(name.indexOf(":") + 1);
}

/** The child elements with this name, matched without regard to case. */
function kids(n: XmlNode, name: string): XmlNode[] {
  const want = name.toLowerCase();
  return n.children.filter((c) => local(c.name).toLowerCase() === want);
}

/** The first child element with this name, or undefined. */
function kid(n: XmlNode | undefined, name: string): XmlNode | undefined {
  return n ? kids(n, name)[0] : undefined;
}

/** An attribute's value, matched without regard to case; undefined when it is absent. */
function attr(n: XmlNode | undefined, name: string): string | undefined {
  if (!n) return undefined;
  if (Object.hasOwn(n.attrs, name)) return n.attrs[name];
  const want = name.toLowerCase();
  for (const k of Object.keys(n.attrs)) if (local(k).toLowerCase() === want) return n.attrs[k];
  return undefined;
}

/** The trimmed text of a child element, or undefined when it is absent or empty. */
function textOf(n: XmlNode | undefined, name: string): string | undefined {
  const t = kid(n, name)?.text.trim();
  return t ? t : undefined;
}

/** A true or false attribute value, or undefined when it is absent or is neither. */
function flag(v: string | undefined): boolean | undefined {
  if (v === undefined) return undefined;
  const t = v.trim().toLowerCase();
  if (t === "true" || t === "1") return true;
  if (t === "false" || t === "0") return false;
  return undefined;
}

/** A number from a text, or undefined when it is not a finite number. */
function num(s: string | undefined): number | undefined {
  if (s === undefined || s.trim() === "") return undefined;
  const v = Number(s.trim());
  return Number.isFinite(v) ? v : undefined;
}

/** A point or direction from its X, Y and Z children, or undefined when one is missing. */
function vec(n: XmlNode | undefined): Vec3 | undefined {
  if (!n) return undefined;
  const x = num(textOf(n, "X"));
  const y = num(textOf(n, "Y"));
  const z = num(textOf(n, "Z"));
  return x === undefined || y === undefined || z === undefined ? undefined : [x, y, z];
}

/** The IfcGuid of each Component element in a list, skipping any without one. */
function guidsOf(components: XmlNode[]): string[] {
  const out: string[] = [];
  for (const c of components) {
    const g = attr(c, "IfcGuid");
    if (g) out.push(g);
  }
  return out;
}

/** The Component elements directly in `n` and inside its Components wrapper (3.0's Color > Components > Component). */
function componentsIn(n: XmlNode): XmlNode[] {
  return [...kids(n, "Component"), ...kids(n, "Components").flatMap((c) => kids(c, "Component"))];
}

/** How many elements with this name there are anywhere below `n`. */
function countBelow(n: XmlNode, name: string): number {
  const want = name.toLowerCase();
  let count = 0;
  const stack: XmlNode[] = [...n.children];
  while (stack.length) {
    const c = stack.pop() as XmlNode;
    if (local(c.name).toLowerCase() === want) count++;
    for (const k of c.children) stack.push(k);
  }
  return count;
}

/** One viewpoint as its markup.bcf lists it: its guid, its index, and the file names of its view and snapshot. */
interface ViewpointRef {
  guid: string;
  index?: number;
  file?: string;
  snapshot?: string;
}

/** Everything a read needs about the zip: its files, what has been used, and what is being counted. */
interface Context {
  paths: string[];
  lower: Map<string, string>;
  files: Map<string, () => Uint8Array>;
  used: Set<string>;
  skipped: Record<string, number>;
  warnings: string[];
  /** 3.0's documents.xml: each document's file name and description by its Guid */
  documents: Map<string, { filename?: string; description?: string }>;
}

function skip(ctx: Context, key: string, n = 1): void {
  if (n > 0) ctx.skipped[key] = (ctx.skipped[key] ?? 0) + n;
}

/**
 * The path of a file a markup names, relative to its topic folder: first the exact path, then the
 * file's own name in the same folder. Undefined when the zip has neither.
 */
function findEntry(ctx: Context, folder: string, name: string): string | undefined {
  const clean = name.replace(/\\/g, "/").replace(/^\.\//, "");
  const dir = folder ? `${folder.toLowerCase()}/` : "";
  const exact = (folder ? `${folder}/${clean}` : clean).toLowerCase();
  for (const [path, low] of ctx.lower) if (low === exact) return path;
  const same = dir + baseName(clean).toLowerCase();
  for (const [path, low] of ctx.lower) if (low === same) return path;
  return undefined;
}

function readText(ctx: Context, path: string): string {
  const get = ctx.files.get(path);
  if (!get) throw new Error(`the zip has no ${path}`);
  ctx.used.add(path);
  return decodeMarkup(get());
}

/**
 * The text of a markup or version file: UTF-16 when a byte order mark says so, ISO-8859-1 or windows-1252 when the
 * XML declaration does (some exporters write these), else UTF-8.
 */
function decodeMarkup(bytes: Uint8Array): string {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return decodeText(bytes);
  const head = String.fromCharCode(...bytes.subarray(0, 200));
  const declared = /^<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(head)?.[1];
  if (declared && /^(iso-8859-1|latin1|windows-1252|cp1252|us-ascii)$/i.test(declared)) return decodeLatin1(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

/** The comments of one topic, from the root's Comment elements (2.0 and 2.1) and the topic's Comments (3.0). */
function readComments(ctx: Context, root: XmlNode, topic: XmlNode): BcfComment[] {
  const found = [...kids(root, "Comment"), ...kids(topic, "Comments").flatMap((c) => kids(c, "Comment"))];
  const out: BcfComment[] = [];
  for (const c of found) {
    // 2.0's Topic element on a comment repeats the topic's Guid
    skip(ctx, "Comment Topic", kids(c, "Topic").length);
    const comment: BcfComment = { guid: attr(c, "Guid") ?? "", text: kid(c, "Comment")?.text.trim() ?? "" };
    const date = textOf(c, "Date");
    if (date !== undefined) comment.date = date;
    const author = textOf(c, "Author");
    if (author !== undefined) comment.author = author;
    const viewpointGuid = attr(kid(c, "Viewpoint"), "Guid");
    if (viewpointGuid !== undefined) comment.viewpointGuid = viewpointGuid;
    const modifiedDate = textOf(c, "ModifiedDate");
    if (modifiedDate !== undefined) comment.modifiedDate = modifiedDate;
    const modifiedAuthor = textOf(c, "ModifiedAuthor");
    if (modifiedAuthor !== undefined) comment.modifiedAuthor = modifiedAuthor;
    const status = textOf(c, "Status");
    if (status !== undefined) comment.status = status;
    const verbalStatus = textOf(c, "VerbalStatus");
    if (verbalStatus !== undefined) comment.verbalStatus = verbalStatus;
    const replyTo = attr(kid(c, "ReplyToComment"), "Guid");
    if (replyTo !== undefined) comment.replyTo = replyTo;
    out.push(comment);
  }
  return out;
}

/** The viewpoint references of one topic: 2.0 and 2.1 Viewpoints elements at the root, 3.0's Viewpoints > ViewPoint in the topic. */
function readViewpointRefs(ctx: Context, root: XmlNode, topic: XmlNode): ViewpointRef[] {
  const containers = [...kids(root, "Viewpoints"), ...kids(topic, "Viewpoints")];
  const entries: XmlNode[] = [];
  for (const c of containers) {
    if (attr(c, "Guid") !== undefined) entries.push(c);
    else for (const v of kids(c, "ViewPoint")) entries.push(v);
  }
  const refs: ViewpointRef[] = [];
  for (const e of entries) {
    const guid = attr(e, "Guid");
    if (!guid) {
      skip(ctx, "Viewpoint without Guid");
      continue;
    }
    const ref: ViewpointRef = { guid };
    const index = num(textOf(e, "Index"));
    if (index !== undefined) ref.index = index;
    const file = textOf(e, "Viewpoint");
    if (file !== undefined) ref.file = file;
    const snapshot = textOf(e, "Snapshot");
    if (snapshot !== undefined) ref.snapshot = snapshot;
    refs.push(ref);
  }
  return refs;
}

/** The camera, selection, visibility, colours, lines and clipping planes of one .bcfv (VisualizationInfo). */
function readVisualization(ctx: Context, vi: XmlNode): Omit<BcfViewpoint, "guid" | "index" | "snapshot"> {
  const out: Omit<BcfViewpoint, "guid" | "index" | "snapshot"> = { selected: [], colorings: [], lines: [], clippingPlanes: [] };

  const perspective = kid(vi, "PerspectiveCamera");
  const orthogonal = kid(vi, "OrthogonalCamera");
  const cam = perspective ?? orthogonal;
  if (cam) {
    const position = vec(kid(cam, "CameraViewPoint"));
    const direction = vec(kid(cam, "CameraDirection"));
    const up = vec(kid(cam, "CameraUpVector"));
    if (position && direction && up) {
      const camera: BcfCamera = { kind: perspective ? "perspective" : "orthogonal", position, direction, up };
      const fov = num(textOf(cam, "FieldOfView"));
      if (fov !== undefined) camera.fieldOfView = fov;
      const scale = num(textOf(cam, "ViewToWorldScale"));
      if (scale !== undefined) camera.viewToWorldScale = scale;
      const aspect = num(textOf(cam, "AspectRatio"));
      if (aspect !== undefined) camera.aspectRatio = aspect;
      out.camera = camera;
    } else {
      ctx.warnings.push("a viewpoint's camera is missing its viewpoint, direction or up vector; no camera read");
    }
  }

  const components = kid(vi, "Components");
  if (components) {
    // 2.1 and 3.0: Selection, Visibility and Coloring elements
    const selection = kid(components, "Selection");
    // a loop, not push(...list): a spread of a very long list throws RangeError
    if (selection) for (const g of guidsOf(componentsIn(selection))) out.selected.push(g);
    const visibility = kid(components, "Visibility");
    if (visibility) {
      const defaultVisible = flag(attr(visibility, "DefaultVisibility")) ?? false;
      const exceptions = kid(visibility, "Exceptions");
      out.visibility = { defaultVisible, exceptions: guidsOf(exceptions ? kids(exceptions, "Component") : []) };
    }
    for (const coloring of kids(components, "Coloring")) {
      for (const c of kids(coloring, "Color")) {
        const color = attr(c, "Color");
        if (color === undefined) continue;
        out.colorings.push({ color, guids: guidsOf(componentsIn(c)) });
      }
    }
    // 2.0: each Component carries its own Selected, Visible and Color attributes, and there is no
    // Selection or Visibility element. 2.0 has no DefaultVisibility, so the default is read from the
    // flags: when a viewpoint lists components as Visible="true", those are the only ones shown (the
    // 2.0 single-visible-wall case is the 2.1 and 3.0 DefaultVisibility="false" case, written this way);
    // otherwise the components marked Visible="false" are the exceptions to a default of visible.
    const direct = kids(components, "Component");
    if (direct.length && !selection && !visibility) {
      for (const g of guidsOf(direct.filter((c) => flag(attr(c, "Selected")) === true))) out.selected.push(g);
      const shown = direct.filter((c) => flag(attr(c, "Visible")) === true);
      const hidden = direct.filter((c) => flag(attr(c, "Visible")) === false);
      if (shown.length) out.visibility = { defaultVisible: false, exceptions: guidsOf(shown) };
      else if (hidden.length) out.visibility = { defaultVisible: true, exceptions: guidsOf(hidden) };
      const byColor = new Map<string, string[]>();
      for (const c of direct) {
        const color = attr(c, "Color");
        const g = attr(c, "IfcGuid");
        if (color === undefined || !g) continue;
        // appended in place: copying the list for each component made this quadratic in the components of a colour
        const list = byColor.get(color);
        if (list) list.push(g);
        else byColor.set(color, [g]);
      }
      for (const [color, guids] of byColor) out.colorings.push({ color, guids });
    }
    skip(ctx, "OriginatingSystem", countBelow(components, "OriginatingSystem"));
    skip(ctx, "AuthoringToolId", countBelow(components, "AuthoringToolId"));
  }

  const lines = kid(vi, "Lines");
  if (lines) {
    for (const l of kids(lines, "Line")) {
      const a = vec(kid(l, "StartPoint"));
      const b = vec(kid(l, "EndPoint"));
      if (a && b) out.lines.push([a, b]);
    }
  }

  const planes = kid(vi, "ClippingPlanes");
  for (const cp of planes ? kids(planes, "ClippingPlane") : []) {
    const location = vec(kid(cp, "Location"));
    const direction = vec(kid(cp, "Direction"));
    if (location && direction) out.clippingPlanes.push({ location, direction });
  }

  // bitmaps are not read yet; 2.0 and 2.1 write them at the root or in Bitmaps, 3.0 in Bitmaps
  skip(ctx, "Bitmap", countBelow(vi, "Bitmap"));
  skip(ctx, "ViewSetupHints", countBelow(vi, "ViewSetupHints"));
  return out;
}

/** One topic folder: its markup.bcf read into a topic, with its viewpoints and their pictures. */
/**
 * A path a markup names, from the topic's folder ("../model.ifc" is at the zip's root), as the zip's own entry
 * name; then the name alone in the topic's folder. Undefined when the zip has neither.
 */
function entryFrom(ctx: Context, folder: string, ref: string): string | undefined {
  const parts: string[] = folder ? folder.split("/") : [];
  for (const seg of ref.replace(/\\/g, "/").split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  const want = parts.join("/").toLowerCase();
  for (const [path, low] of ctx.lower) if (low === want) return path;
  return findEntry(ctx, folder, ref);
}

/** Whether a reference is a URL rather than a path in the zip. */
const isUrl = (ref: string): boolean => /^[a-z][a-z0-9+.-]*:\/\//i.test(ref);

/** The models the topic was raised on: Header > File (2.0, 2.1) and Header > Files > File (3.0). */
function readModelFiles(ctx: Context, folder: string, root: XmlNode): BcfModelFile[] {
  const header = kid(root, "Header");
  if (!header) return [];
  const out: BcfModelFile[] = [];
  for (const f of [...kids(header, "File"), ...kids(header, "Files").flatMap((fs) => kids(fs, "File"))]) {
    const file: BcfModelFile = { isExternal: flag(attr(f, "isExternal")) ?? true };
    const filename = textOf(f, "Filename");
    if (filename !== undefined) file.filename = filename;
    const date = textOf(f, "Date");
    if (date !== undefined) file.date = date;
    const reference = textOf(f, "Reference");
    if (reference !== undefined) file.reference = reference;
    const project = attr(f, "IfcProject");
    if (project) file.ifcProject = project;
    const spatial = attr(f, "IfcSpatialStructureElement");
    if (spatial) file.ifcSpatialStructureElement = spatial;
    if (reference !== undefined && !isUrl(reference)) {
      const path = entryFrom(ctx, folder, reference);
      const read = path ? ctx.files.get(path) : undefined;
      if (path && read) {
        ctx.used.add(path);
        file.inZip = { path, read };
      }
    }
    out.push(file);
  }
  return out;
}

/** The topic's BimSnippet (2.0, 2.1), with its text when the zip holds the snippet. */
function readSnippet(ctx: Context, folder: string, topic: XmlNode): BcfSnippet | undefined {
  const b = kid(topic, "BimSnippet");
  const reference = textOf(b, "Reference");
  if (!b || reference === undefined) return undefined;
  const out: BcfSnippet = { isExternal: flag(attr(b, "isExternal")) ?? false, reference };
  const type = attr(b, "SnippetType");
  if (type) out.type = type;
  const schema = textOf(b, "ReferenceSchema");
  if (schema !== undefined) out.referenceSchema = schema;
  if (!out.isExternal && !isUrl(reference)) {
    const path = entryFrom(ctx, folder, reference);
    if (path) out.text = readText(ctx, path);
    else ctx.warnings.push(`${folder || "the root"}: the BIM snippet ${reference} is not in the zip`);
  }
  return out;
}

/**
 * The topic's document references: 2.0's DocumentReferences and 2.1's DocumentReference (ReferencedDocument, a
 * URL or a path from the topic's folder), and 3.0's DocumentReferences > DocumentReference (Url, or DocumentGuid
 * naming a document in documents.xml, kept as documents/<guid>).
 */
function readDocuments(ctx: Context, folder: string, topic: XmlNode): BcfDocument[] {
  const refs = [...kids(topic, "DocumentReference")];
  for (const d of kids(topic, "DocumentReferences")) {
    const inner = kids(d, "DocumentReference");
    if (inner.length) for (const r of inner) refs.push(r);
    else if (d.children.length) refs.push(d);
  }
  const out: BcfDocument[] = [];
  for (const r of refs) {
    const doc: BcfDocument = {};
    const guid = attr(r, "Guid");
    if (guid) doc.guid = guid;
    const description = textOf(r, "Description");
    if (description !== undefined) doc.description = description;
    const url = textOf(r, "Url");
    const referenced = textOf(r, "ReferencedDocument");
    const documentGuid = textOf(r, "DocumentGuid");
    if (url !== undefined) doc.url = url;
    else if (referenced !== undefined) {
      if (flag(attr(r, "isExternal")) === true || isUrl(referenced)) doc.url = referenced;
      else {
        const path = entryFrom(ctx, folder, referenced);
        const get = path ? ctx.files.get(path) : undefined;
        if (path && get) {
          ctx.used.add(path);
          doc.file = { name: baseName(path), bytes: get() };
        } else doc.url = referenced;
      }
    } else if (documentGuid !== undefined) {
      doc.documentGuid = documentGuid;
      const listed = ctx.documents.get(documentGuid.toLowerCase());
      const path = ctx.paths.find((p) => /(^|\/)documents\/[^/]+$/i.test(p) && baseName(p).toLowerCase() === documentGuid.toLowerCase());
      const get = path ? ctx.files.get(path) : undefined;
      if (path && get) {
        ctx.used.add(path);
        doc.file = { name: listed?.filename ?? documentGuid, bytes: get() };
      } else ctx.warnings.push(`${folder || "the root"}: the document ${documentGuid} is not in the zip`);
      if (doc.description === undefined && listed?.description !== undefined) doc.description = listed.description;
    }
    out.push(doc);
  }
  return out;
}

/** The Guids of related topics: RelatedTopic elements (2.1; 3.0 inside RelatedTopics) and 2.0's RelatedTopics with its own Guid. */
function readRelated(topic: XmlNode): string[] {
  const out: string[] = [];
  for (const r of kids(topic, "RelatedTopic")) {
    const g = attr(r, "Guid");
    if (g) out.push(g);
  }
  for (const r of kids(topic, "RelatedTopics")) {
    const own = attr(r, "Guid");
    if (own) out.push(own);
    for (const k of kids(r, "RelatedTopic")) {
      const g = attr(k, "Guid");
      if (g) out.push(g);
    }
  }
  return out;
}

function readTopic(ctx: Context, markupPath: string): BcfTopic | undefined {
  const folder = folderOf(markupPath);
  const root = parseXml(readText(ctx, markupPath));
  if (local(root.name).toLowerCase() !== "markup") {
    ctx.warnings.push(`${markupPath} is not a BCF markup file (its root is ${root.name}); skipped`);
    skip(ctx, "markup.bcf not Markup");
    return undefined;
  }
  const topic = kid(root, "Topic");
  if (!topic) {
    ctx.warnings.push(`${markupPath} has no Topic element; skipped`);
    skip(ctx, "markup.bcf without Topic");
    return undefined;
  }

  const guid = attr(topic, "Guid");
  if (!guid) ctx.warnings.push(`${markupPath}: the Topic has no Guid; its folder name is used`);
  const folderName = baseName(folder);
  const out: BcfTopic = {
    guid: guid ?? folderName,
    title: textOf(topic, "Title") ?? "",
    labels: [],
    referenceLinks: [],
    comments: readComments(ctx, root, topic),
    viewpoints: [],
    files: readModelFiles(ctx, folder, root),
    documents: readDocuments(ctx, folder, topic),
    relatedTopics: readRelated(topic),
  };
  const type = attr(topic, "TopicType");
  if (type) out.type = type;
  const status = attr(topic, "TopicStatus");
  if (status) out.status = status;
  const priority = textOf(topic, "Priority");
  if (priority !== undefined) out.priority = priority;
  const creationDate = textOf(topic, "CreationDate");
  if (creationDate !== undefined) out.creationDate = creationDate;
  const creationAuthor = textOf(topic, "CreationAuthor");
  if (creationAuthor !== undefined) out.creationAuthor = creationAuthor;
  const modifiedDate = textOf(topic, "ModifiedDate");
  if (modifiedDate !== undefined) out.modifiedDate = modifiedDate;
  const assignedTo = textOf(topic, "AssignedTo");
  if (assignedTo !== undefined) out.assignedTo = assignedTo;
  const dueDate = textOf(topic, "DueDate");
  if (dueDate !== undefined) out.dueDate = dueDate;
  const description = textOf(topic, "Description");
  if (description !== undefined) out.description = description;

  // labels: 2.0 and 2.1 write one Labels element per label; 3.0 wraps them in one Labels element
  for (const l of kids(topic, "Labels")) {
    const parts = kids(l, "Label");
    const texts = parts.length ? parts.map((p) => p.text.trim()) : [l.text.trim()];
    for (const t of texts) if (t) out.labels.push(t);
  }
  // reference links: direct in 2.x, inside ReferenceLinks in 3.0
  for (const r of [...kids(topic, "ReferenceLink"), ...kids(topic, "ReferenceLinks").flatMap((c) => kids(c, "ReferenceLink"))]) {
    const t = r.text.trim();
    if (t) out.referenceLinks.push(t);
  }

  const modifiedAuthor = textOf(topic, "ModifiedAuthor");
  if (modifiedAuthor !== undefined) out.modifiedAuthor = modifiedAuthor;
  const stage = textOf(topic, "Stage");
  if (stage !== undefined) out.stage = stage;
  const index = num(textOf(topic, "Index"));
  if (index !== undefined) out.index = index;
  const snippet = readSnippet(ctx, folder, topic);
  if (snippet) out.bimSnippet = snippet;
  // what the reader does not use yet
  if (attr(topic, "ServerAssignedId") !== undefined) skip(ctx, "ServerAssignedId");

  // viewpoints, each with its .bcfv and snapshot beside the markup
  for (const ref of readViewpointRefs(ctx, root, topic)) {
    const vp: BcfViewpoint = { guid: ref.guid, selected: [], colorings: [], lines: [], clippingPlanes: [] };
    if (ref.index !== undefined) vp.index = ref.index;
    const bcfvPath = ref.file ? findEntry(ctx, folder, ref.file) : undefined;
    if (!bcfvPath) {
      ctx.warnings.push(`${markupPath}: the viewpoint ${ref.guid} names no .bcfv file in the zip`);
      skip(ctx, "viewpoint file missing");
    } else {
      try {
        const vi = parseXml(readText(ctx, bcfvPath));
        if (local(vi.name).toLowerCase() !== "visualizationinfo") throw new Error("its root is not VisualizationInfo");
        const v = readVisualization(ctx, vi);
        Object.assign(vp, v);
      } catch (e) {
        ctx.warnings.push(`${bcfvPath}: ${e instanceof Error ? e.message : "not readable"}`);
        skip(ctx, "viewpoint not readable");
      }
    }
    if (ref.snapshot) {
      const snapPath = findEntry(ctx, folder, ref.snapshot);
      const get = snapPath ? ctx.files.get(snapPath) : undefined;
      if (snapPath && get) {
        ctx.used.add(snapPath);
        vp.snapshot = { name: baseName(ref.snapshot), bytes: get() };
      } else {
        ctx.warnings.push(`${markupPath}: the snapshot ${ref.snapshot} is not in the zip`);
      }
    }
    out.viewpoints.push(vp);
  }
  return out;
}

/** The project file (project.bcfp, or 2.x's ProjectExtension): its id and name. */
function readProject(ctx: Context, path: string): { id: string; name?: string } | undefined {
  const root = parseXml(readText(ctx, path));
  const project = kid(root, "Project");
  const id = attr(project, "ProjectId");
  if (!project || !id) return undefined;
  const name = textOf(project, "Name");
  return name !== undefined ? { id, name } : { id };
}

/**
 * Reads a BCF file (a .bcf or .bcfzip: a zip of topic folders with markup.bcf) into its topics, their
 * comments and viewpoints (camera, selection, visibility, colours, lines, clipping planes, snapshot), and
 * the project. Throws an Error when the bytes are not a zip or the zip has no markup.bcf. A topic whose
 * markup or viewpoint cannot be read is skipped with a warning and counted.
 */
export function readBcf(bytes: Uint8Array, name: string): BcfFile {
  let files: Map<string, () => Uint8Array>;
  try {
    files = unzip(bytes);
  } catch {
    throw new Error(`${name} isn't a BCF file: it isn't a zip archive`);
  }
  const paths = [...files.keys()].filter((p) => !p.endsWith("/"));
  const ctx: Context = {
    paths,
    lower: new Map(paths.map((p) => [p, p.toLowerCase()])),
    files,
    used: new Set<string>(),
    skipped: {},
    warnings: [],
    documents: new Map(),
  };

  const markups = paths.filter((p) => baseName(p).toLowerCase() === "markup.bcf");
  if (markups.length === 0) throw new Error(`${name} isn't a BCF file: its zip has no markup.bcf`);

  // bcf.version at the root gives the version; 2.x and 3.0 write it the same way
  let version = "unknown";
  const versionPath = paths.find((p) => p.toLowerCase() === "bcf.version");
  if (versionPath) {
    try {
      const root = parseXml(readText(ctx, versionPath));
      version = attr(root, "VersionId") ?? textOf(root, "DetailedVersion") ?? "unknown";
    } catch (e) {
      ctx.warnings.push(`bcf.version: ${e instanceof Error ? e.message : "not readable"}`);
    }
  } else {
    ctx.warnings.push("the zip has no bcf.version; the version is unknown");
  }
  if (version !== "unknown" && !["2.0", "2.1", "3.0"].includes(version)) {
    ctx.warnings.push(`BCF version ${version} is not one Rodeo knows; it is read by the same rules as 3.0`);
  }

  // project.bcfp at the root
  let project: BcfFile["project"];
  const projectPath = paths.find((p) => p.toLowerCase() === "project.bcfp");
  if (projectPath) {
    try {
      project = readProject(ctx, projectPath);
    } catch (e) {
      ctx.warnings.push(`project.bcfp: ${e instanceof Error ? e.message : "not readable"}`);
    }
  }

  // documents.xml at the root (3.0): the documents a DocumentGuid names
  const documentsPath = paths.find((p) => p.toLowerCase() === "documents.xml");
  if (documentsPath) {
    try {
      const root = parseXml(readText(ctx, documentsPath));
      for (const d of kids(root, "Documents").flatMap((ds) => kids(ds, "Document"))) {
        const guid = attr(d, "Guid");
        if (!guid) continue;
        const entry: { filename?: string; description?: string } = {};
        const filename = textOf(d, "Filename");
        if (filename !== undefined) entry.filename = filename;
        const description = textOf(d, "Description");
        if (description !== undefined) entry.description = description;
        ctx.documents.set(guid.toLowerCase(), entry);
      }
    } catch (e) {
      ctx.warnings.push(`documents.xml: ${e instanceof Error ? e.message : "not readable"}`);
    }
  }

  const topics: BcfTopic[] = [];
  for (const markup of markups) {
    try {
      const t = readTopic(ctx, markup);
      if (t) topics.push(t);
    } catch (e) {
      ctx.warnings.push(`${markup}: ${e instanceof Error ? e.message : "not readable"}; skipped`);
      skip(ctx, "markup.bcf not readable");
    }
  }

  // every file the reader did not open is counted by its kind, so a reader knows what the file carried
  for (const p of paths) {
    if (ctx.used.has(p)) continue;
    const base = baseName(p).toLowerCase();
    if (base === "extensions.xml") skip(ctx, "extensions.xml");
    else if (base.endsWith(".bcfv")) skip(ctx, "viewpoint not referenced");
    else if (base.includes(".")) skip(ctx, `file ${base.slice(base.lastIndexOf("."))}`);
    else skip(ctx, "file (no extension)");
  }

  const out: BcfFile = { version, topics, skipped: ctx.skipped, warnings: ctx.warnings };
  if (project) out.project = project;
  return out;
}
