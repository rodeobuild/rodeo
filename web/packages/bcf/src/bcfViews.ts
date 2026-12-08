// A BCF file's topics as Rodeo takes them (bcfImport.ts): each viewpoint's camera as a named view in millimetres,
// and the rows of the issues worksheet. No app state, so bcf.check covers it in Node.

import type { NewSheetCell } from "@rodeo.build/vwx";
import type { BcfCamera, BcfFile, BcfTopic, Vec3 } from "./read.ts";
import type { MeshView } from "@rodeo.build/format";

/** a BCF camera's numbers are metres */
const MM = 1000;
/** how far ahead of a BCF camera its saved view looks (the file gives a direction, not a point): 10 m */
const REACH = 10 * MM;
const HEAD = ["Topic", "Status", "Priority", "Assigned to", "Due", "Author", "Date", "Saved view"];

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * A BCF camera as a named view, in millimetres: its up made square to its direction, looking at a point 10 m ahead.
 * `available` is the width over height of the view it will be seen in: when that is narrower than the camera's own
 * (AspectRatio, 1 when a 2.x file gives none, as BCF 3.0 says to read older files), the view is made taller so
 * everything the camera showed stays in sight, as BCF 3.0's implementation notes do it (AdjustToRatio).
 */
export function bcfView(name: string, cam: BcfCamera, available?: number): MeshView | null {
  const dir = unit(cam.direction);
  if (!dir.some((x) => x !== 0)) return null;
  // the file's up is meant square to the direction but is not always written so; z up when it is missing or along it
  const square = (u: Vec3): Vec3 => {
    const d = dot(u, dir);
    return unit([u[0] - d * dir[0], u[1] - d * dir[1], u[2] - d * dir[2]]);
  };
  let up = square(cam.up);
  if (!up.some((x) => x !== 0)) up = square([0, 0, 1]);
  if (!up.some((x) => x !== 0)) up = square([0, 1, 0]);
  const right = cross(dir, up);
  const location: Vec3 = [cam.position[0] * MM, cam.position[1] * MM, cam.position[2] * MM];
  const target: Vec3 = [location[0] + dir[0] * REACH, location[1] + dir[1] * REACH, location[2] + dir[2] * REACH];
  const own = cam.aspectRatio && cam.aspectRatio > 0 ? cam.aspectRatio : 1;
  const aspect = available && available > 0 ? available : own;
  // how much taller the view is made so the camera's width still fits
  const grow = aspect < own ? own / aspect : 1;
  if (cam.kind === "perspective") {
    // BCF's field of view is the angle up the view; the frustum is given at a near distance of 1
    const fov = cam.fieldOfView && cam.fieldOfView > 0 && cam.fieldOfView < 180 ? cam.fieldOfView : 60;
    const top = Math.tan((fov * Math.PI) / 360) * grow;
    return { name, projection: "perspective", location, direction: dir, up, right, frustum: { left: -top * aspect, right: top * aspect, bottom: -top, top, near: 1 }, target };
  }
  // an orthogonal camera's ViewToWorldScale is the height of the model the view shows, metres (BCF 3.0's camera figure)
  const half = (((cam.viewToWorldScale && cam.viewToWorldScale > 0 ? cam.viewToWorldScale : 10) * MM) / 2) * grow;
  return { name, projection: "parallel", location, direction: dir, up, right, frustum: { left: -half * aspect, right: half * aspect, bottom: -half, top: half, near: 0 }, target };
}

/** `base`, or `base 2`, `base 3`… when `taken` has it; the name is added to `taken`. */
export function freeName(base: string, taken: Set<string>): string {
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  taken.add(name);
  return name;
}

/** The views a file's topics make, each viewpoint with a camera named after its topic, and the names by topic and viewpoint. */
export function bcfViews(file: BcfFile, taken: Set<string>, available?: number): { views: MeshView[]; names: Map<BcfTopic, Map<string, string>> } {
  const views: MeshView[] = [];
  const names = new Map<BcfTopic, Map<string, string>>();
  for (const t of file.topics) {
    const withCamera = t.viewpoints.filter((v) => v.camera);
    const mine = new Map<string, string>();
    withCamera.forEach((v, i) => {
      const base = (t.title.trim() || "BCF topic") + (withCamera.length > 1 ? ` (${i + 1})` : "");
      const view = bcfView(freeName(base, taken), v.camera!, available);
      if (!view) return;
      views.push(view);
      mine.set(v.guid, view.name);
    });
    names.set(t, mine);
  }
  return { views, names };
}

/** "2026-12-07" from a BCF date-time, else as written. */
const day = (d: string | undefined): string => (d && /^\d{4}-\d\d-\d\d/.test(d) ? d.slice(0, 10) : (d ?? ""));

/** The worksheet's rows: a header, then each topic's row, its description, models, documents and related topics, and its comments. */
export function bcfRows(file: BcfFile, names: Map<BcfTopic, Map<string, string>>): (NewSheetCell | null)[][] {
  const cell = (value: string | undefined): NewSheetCell | null => (value ? { value } : null);
  const rows: (NewSheetCell | null)[][] = [HEAD.map((value): NewSheetCell => ({ value, bold: true }))];
  const line = (value: string): (NewSheetCell | null)[] => [{ value }, null, null, null, null, null, null, null];
  const titles = new Map(file.topics.map((t) => [t.guid.toLowerCase(), t.title || "(untitled)"]));
  for (const t of file.topics) {
    const views = [...(names.get(t)?.values() ?? [])];
    rows.push([{ value: t.title || "(untitled)", bold: true }, cell(t.status), cell(t.priority), cell(t.assignedTo), cell(day(t.dueDate)), cell(t.creationAuthor), cell(day(t.creationDate)), cell(views.join(", "))]);
    if (t.description?.trim()) rows.push(line(t.description.trim()));
    // the models it was raised on, the documents it refers to and the topics it is related to
    const models = t.files.map((f) => f.filename ?? f.reference).filter((x): x is string => !!x);
    if (models.length) rows.push(line(`Models: ${models.join(", ")}`));
    for (const d of t.documents) {
      const where = d.url ?? d.file?.name;
      const said = [...new Set([d.description, where].filter((x): x is string => !!x))];
      if (said.length) rows.push(line(`Document: ${said.join(" — ")}`));
    }
    if (t.relatedTopics.length) rows.push(line(`Related: ${t.relatedTopics.map((g) => titles.get(g.toLowerCase()) ?? g).join(", ")}`));
    for (const c of t.comments) {
      if (!c.text.trim()) continue;
      const view = c.viewpointGuid ? names.get(t)?.get(c.viewpointGuid) : undefined;
      rows.push([{ value: `“${c.text.trim()}”` }, null, null, null, null, cell(c.author), cell(day(c.date)), cell(view)]);
    }
  }
  return rows;
}
