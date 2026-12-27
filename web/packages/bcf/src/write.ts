// BCF (BIM Collaboration Format) written from the model the reader fills (read.ts's BcfFile): a zip with bcf.version,
// project.bcfp and a folder per topic, each holding its markup.bcf, its viewpoints (.bcfv: the components a view selects,
// shows and colours, its lines and clipping planes, and its camera) and their snapshot pictures. BCF 2.1 keeps comments
// and viewpoints beside the Topic element, 3.0 inside it: the two layouts read.ts takes. No DOM or Node APIs. Like the
// public samples, no element is in a default namespace (the readers match names without one). Elements come in the
// order buildingSMART's schemas give, and what a version requires is written even where the topic doesn't say it.
// Not written: a model file's own bytes (its reference is), a document's file, a topic's BIM snippet's text, and what
// only BCF 2.0 has (a comment's status and the comment it answers).

import { zipFiles } from "@rodeo.build/codecs";
import type { BcfFile, BcfModelFile, BcfTopic, BcfViewpoint, Vec3 } from "./read.ts";

export const BCF_WRITE_VERSIONS = ["2.1", "3.0"] as const;
export type BcfWriteVersion = (typeof BCF_WRITE_VERSIONS)[number];

const enc = new TextEncoder();
const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';

/**
 * A text as XML: its markup characters escaped, and the characters XML 1.0 has no form for left out (a vertical tab or a
 * form feed pasted from a word processor, say): one of them makes the whole markup unparseable, even written as a
 * reference. Tab, line feed and carriage return stay.
 */
function esc(v: string | number | boolean): string {
  return String(v)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** An element holding a text, or nothing when the text is undefined. */
function el(name: string, text: string | number | boolean | undefined): string {
  return text === undefined ? "" : `<${name}>${esc(text)}</${name}>`;
}

/** A number as the file writes it (0 for one that is not finite). */
const num = (v: number): number => (Number.isFinite(v) ? v : 0);

/** A vector as the X, Y and Z elements BCF gives it. */
function vec(name: string, v: Vec3): string {
  return `<${name}><X>${num(v[0])}</X><Y>${num(v[1])}</Y><Z>${num(v[2])}</Z></${name}>`;
}

/** A component element for each IfcGuid. */
const components = (guids: string[]): string => guids.map((g) => `<Component IfcGuid="${esc(g)}"/>`).join("");

/** A viewpoint's .bcfv (VisualizationInfo): its components, its camera, its lines and its clipping planes. */
function visualizationXml(vp: BcfViewpoint, version: BcfWriteVersion): string {
  const v3 = version === "3.0";
  const parts: string[] = [];
  const shown: string[] = [];
  if (vp.selected.length) shown.push(`<Selection>${components(vp.selected)}</Selection>`);
  if (vp.visibility) {
    const exceptions = vp.visibility.exceptions.length ? `<Exceptions>${components(vp.visibility.exceptions)}</Exceptions>` : "";
    shown.push(`<Visibility DefaultVisibility="${vp.visibility.defaultVisible}">${exceptions}</Visibility>`);
  }
  const colorings = vp.colorings.filter((c) => c.guids.length);
  // 2.1 requires a Visibility beside whatever else is said of the components: all are shown
  if (!v3 && !vp.visibility && (shown.length || colorings.length)) shown.push('<Visibility DefaultVisibility="true"/>');
  if (colorings.length) {
    const colors = colorings.map((c) => {
      const of = components(c.guids);
      return `<Color Color="${esc(c.color.replace("#", "").toUpperCase())}">${v3 ? `<Components>${of}</Components>` : of}</Color>`;
    });
    shown.push(`<Coloring>${colors.join("")}</Coloring>`);
  }
  if (shown.length) parts.push(`<Components>${shown.join("")}</Components>`);
  const cam = vp.camera;
  if (cam) {
    const perspective = cam.kind === "perspective";
    const tag = perspective ? "PerspectiveCamera" : "OrthogonalCamera";
    const scale = perspective ? el("FieldOfView", cam.fieldOfView) : el("ViewToWorldScale", cam.viewToWorldScale);
    parts.push(`<${tag}>${vec("CameraViewPoint", cam.position)}${vec("CameraDirection", cam.direction)}${vec("CameraUpVector", cam.up)}${scale}${v3 ? el("AspectRatio", cam.aspectRatio ?? 4 / 3) : ""}</${tag}>`);
  }
  if (vp.lines.length) parts.push(`<Lines>${vp.lines.map(([a, b]) => `<Line>${vec("StartPoint", a)}${vec("EndPoint", b)}</Line>`).join("")}</Lines>`);
  if (vp.clippingPlanes.length) {
    parts.push(`<ClippingPlanes>${vp.clippingPlanes.map((c) => `<ClippingPlane>${vec("Location", c.location)}${vec("Direction", c.direction)}</ClippingPlane>`).join("")}</ClippingPlanes>`);
  }
  return `${HEAD}<VisualizationInfo Guid="${esc(vp.guid)}">${parts.join("")}</VisualizationInfo>\n`;
}

/** A model the topic was raised on, as the markup's Header gives it. */
function fileXml(f: BcfModelFile, version: BcfWriteVersion): string {
  const external = version === "3.0" ? "IsExternal" : "isExternal";
  const project = f.ifcProject ? ` IfcProject="${esc(f.ifcProject)}"` : "";
  const spatial = f.ifcSpatialStructureElement ? ` IfcSpatialStructureElement="${esc(f.ifcSpatialStructureElement)}"` : "";
  return `<File ${external}="${f.isExternal}"${project}${spatial}>${el("Filename", f.filename)}${el("Date", f.date)}${el("Reference", f.reference)}</File>`;
}

/** A comment as the markup gives it. Its date and author are required; 3.0 leaves an empty text out, 2.1 writes it. */
function commentXml(c: BcfTopic["comments"][number], t: BcfTopic, version: BcfWriteVersion): string {
  const viewpoint = c.viewpointGuid ? `<Viewpoint Guid="${esc(c.viewpointGuid)}"/>` : "";
  const text = version === "3.0" && !c.text.trim() ? "" : el("Comment", c.text);
  const date = c.date ?? t.creationDate ?? NO_DATE;
  return `<Comment Guid="${esc(c.guid)}">${el("Date", date)}${el("Author", c.author ?? t.creationAuthor ?? NO_AUTHOR)}${text}${viewpoint}${el("ModifiedDate", c.modifiedDate)}${el("ModifiedAuthor", c.modifiedAuthor)}</Comment>`;
}

/** What a required date or author says when the topic has none. */
const NO_DATE = "1970-01-01T00:00:00Z";
const NO_AUTHOR = "Unknown";

/** A topic's type and status. 3.0 requires both; a 2.0 file has its status on its comments, the last one standing. */
function typeAndStatus(t: BcfTopic, version: BcfWriteVersion): { type?: string; status?: string } {
  const said = t.comments.filter((c) => c.verbalStatus || c.status).pop();
  const status = t.status ?? said?.verbalStatus ?? said?.status;
  return version === "3.0" ? { type: t.type || "Issue", status: status || "Open" } : { type: t.type, status };
}

/** The markup of one topic: 2.1 puts its comments and viewpoints beside the Topic, 3.0 inside it. */
function markupXml(t: BcfTopic, version: BcfWriteVersion, files: Map<string, { file: string; snapshot?: string }>): string {
  const v3 = version === "3.0";
  const { type, status } = typeAndStatus(t, version);
  const attrs = ` Guid="${esc(t.guid)}"${type ? ` TopicType="${esc(type)}"` : ""}${status ? ` TopicStatus="${esc(status)}"` : ""}`;
  const first = t.comments.find((c) => c.date);
  const comments = t.comments.map((c) => commentXml(c, t, version));
  const related = t.relatedTopics.map((g) => `<RelatedTopic Guid="${esc(g)}"/>`);
  const labels = t.labels.map((l) => el(v3 ? "Label" : "Labels", l));
  const links = t.referenceLinks.map((l) => el("ReferenceLink", l));
  const wrap = (name: string, items: string[]): string => (items.length ? `<${name}>${items.join("")}</${name}>` : "");
  const topic = [
    v3 ? wrap("ReferenceLinks", links) : links.join(""),
    el("Title", t.title),
    el("Priority", t.priority),
    el("Index", t.index),
    v3 ? wrap("Labels", labels) : labels.join(""),
    el("CreationDate", t.creationDate ?? first?.date ?? NO_DATE),
    el("CreationAuthor", t.creationAuthor ?? first?.author ?? NO_AUTHOR),
    el("ModifiedDate", t.modifiedDate),
    el("ModifiedAuthor", t.modifiedAuthor),
    el("DueDate", t.dueDate),
    el("AssignedTo", t.assignedTo),
    el("Stage", t.stage),
    el("Description", t.description),
    v3 ? wrap("RelatedTopics", related) : related.join(""),
    v3 ? wrap("Comments", comments) : "",
    v3 ? wrap("Viewpoints", t.viewpoints.map((vp) => viewpointRef(vp, files, true))) : "",
  ].join("");
  const beside = v3 ? "" : comments.join("") + t.viewpoints.map((vp) => viewpointRef(vp, files, false)).join("");
  const header = t.files.length ? wrap("Header", [v3 ? wrap("Files", t.files.map((f) => fileXml(f, version))) : t.files.map((f) => fileXml(f, version)).join("")]) : "";
  return `${HEAD}<Markup>${header}<Topic${attrs}>${topic}</Topic>${beside}</Markup>\n`;
}

/** A viewpoint's reference in the markup: 2.1's Viewpoints beside the Topic, 3.0's ViewPoint inside its Viewpoints. */
function viewpointRef(vp: BcfViewpoint, files: Map<string, { file: string; snapshot?: string }>, v3: boolean): string {
  const f = files.get(vp.guid);
  const inner = `${el("Viewpoint", f?.file)}${f?.snapshot ? el("Snapshot", f.snapshot) : ""}`;
  return v3 ? `<ViewPoint Guid="${esc(vp.guid)}">${inner}</ViewPoint>` : `<Viewpoints Guid="${esc(vp.guid)}">${inner}</Viewpoints>`;
}

/** A topic with its Guids in lower case, the only way 3.0's schema takes them. */
function lowerGuids(t: BcfTopic): BcfTopic {
  const low = (g: string): string => g.toLowerCase();
  return {
    ...t,
    guid: low(t.guid),
    relatedTopics: t.relatedTopics.map(low),
    comments: t.comments.map((c) => ({ ...c, guid: low(c.guid), viewpointGuid: c.viewpointGuid && low(c.viewpointGuid) })),
    viewpoints: t.viewpoints.map((v) => ({ ...v, guid: low(v.guid) })),
  };
}

/** 3.0's extensions.xml: every type, status, priority, label, user and stage the topics use. */
function extensionsXml(topics: BcfTopic[]): string {
  const list = (group: string, item: string, values: (string | undefined)[]): string => {
    const used = [...new Set(values.filter((v): v is string => !!v?.trim()))];
    return used.length ? `<${group}>${used.map((v) => el(item, v)).join("")}</${group}>` : `<${group}/>`;
  };
  const kinds = topics.map((t) => typeAndStatus(t, "3.0"));
  const users = topics.flatMap((t) => [t.creationAuthor, t.modifiedAuthor, t.assignedTo, ...t.comments.flatMap((c) => [c.author, c.modifiedAuthor])]);
  return `${HEAD}<Extensions>${list("TopicTypes", "TopicType", kinds.map((k) => k.type))}${list("TopicStatuses", "TopicStatus", kinds.map((k) => k.status))}${list("Priorities", "Priority", topics.map((t) => t.priority))}${list("TopicLabels", "TopicLabel", topics.flatMap((t) => t.labels))}${list("Users", "User", users)}${list("SnippetTypes", "SnippetType", [])}${list("Stages", "Stage", topics.map((t) => t.stage))}</Extensions>\n`;
}

/**
 * The BCF file of `file`'s topics in `version` (2.1 or 3.0), as a zip's bytes. Each viewpoint's camera file is
 * Viewpoint_<guid>.bcfv and its snapshot is the picture's own name (or Snapshot_<guid>.png).
 */
export function writeBcf(file: BcfFile, version: BcfWriteVersion = "2.1"): Uint8Array {
  const entries: [string, Uint8Array][] = [];
  const detailed = version === "2.1" ? el("DetailedVersion", version) : "";
  entries.push(["bcf.version", enc.encode(`${HEAD}<Version VersionId="${version}">${detailed}</Version>\n`)]);
  const topics = version === "3.0" ? file.topics.map(lowerGuids) : file.topics;
  if (version === "3.0") entries.push(["extensions.xml", enc.encode(extensionsXml(topics))]);
  if (file.project) {
    const project = `<Project ProjectId="${esc(file.project.id)}">${el("Name", file.project.name)}</Project>`;
    const body = version === "3.0" ? `<ProjectInfo>${project}</ProjectInfo>` : `<ProjectExtension>${project}<ExtensionSchema></ExtensionSchema></ProjectExtension>`;
    entries.push(["project.bcfp", enc.encode(`${HEAD}${body}\n`)]);
  }
  for (const t of topics) {
    const files = new Map<string, { file: string; snapshot?: string }>();
    for (const vp of t.viewpoints) {
      const name = `Viewpoint_${vp.guid}.bcfv`;
      const snapshot = vp.snapshot ? vp.snapshot.name || `Snapshot_${vp.guid}.png` : undefined;
      files.set(vp.guid, { file: name, snapshot });
      entries.push([`${t.guid}/${name}`, enc.encode(visualizationXml(vp, version))]);
      if (vp.snapshot && snapshot) entries.push([`${t.guid}/${snapshot}`, vp.snapshot.bytes]);
    }
    entries.push([`${t.guid}/markup.bcf`, enc.encode(markupXml(t, version, files))]);
  }
  return zipFiles(entries);
}
