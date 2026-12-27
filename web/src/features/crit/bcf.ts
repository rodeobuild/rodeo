// Crit threads as BCF topics (File > Export > Export BCF…): a thread is an issue with its state, its author, its
// replies as comments and a view of its place, so other BIM programs open it over the drawing's IFC (Rodeo writes one
// at the drawing's own coordinates, and BCF's are the IFC's in metres, z up). A comment on a plan gets the plan as its
// view: a camera looking straight down from a little above the layer, with what is over it cut away, and a redline's
// strokes as the view's lines. A pin on the model gets the camera a click on its row gives it. Pure data: bcfExport.ts
// gathers the drawing's part and the pictures.

import type { BcfFile, BcfTopic } from "@rodeo.build/bcf";
import type { Anchor, Stroke } from "../../platform/protocol.ts";
import type { Thread } from "./state.ts";
import { clock, firstLine } from "./util.ts";

type Viewpoint = BcfTopic["viewpoints"][number];
type Vec3 = [number, number, number];

const MM = 1000;
/** how far over its layer a plan is cut, in mm: above sills and furniture, under a ceiling */
const CUT = 2000;
/** the least a plan view shows from top to bottom, in mm */
const PLAN = 10_000;
/** where a pin on the model is seen from when no 3D view is open, from the pin, in mm */
const FROM: Vec3 = [5000, -6000, 4000];

export interface BcfNotes {
  readonly title: string;
  /** the cloud drawing's id */
  readonly fileId: string;
  readonly threads: readonly Thread[];
  /** a layer's height by its id, in mm (0 for one that is gone) */
  readonly elevation: (layerId: string) => number;
  /** the 3D view's camera from what it looks at, in mm, when it is open */
  readonly from: Vec3 | null;
  /** the IFC the drawing was opened from, when it was one */
  readonly model: string | null;
}

/** What a thread's plan view shows: its middle, its height from top to bottom, and its layer's elevation, in mm. */
export interface PlanSpot {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly z: number;
}

/** A thread's place on a plan (its pin and its redline together), or null for one on the model or with no place. */
export function planSpot(anchor: Anchor | null, strokes: readonly Stroke[], elevation: (layerId: string) => number): PlanSpot | null {
  if (anchor?.kind === "3d") return null;
  const layerId = anchor?.layerId ?? strokes[0]?.layerId;
  if (layerId === undefined) return null;
  const xs = [...(anchor ? [anchor.x] : []), ...strokes.flatMap((s) => s.points.map((p) => p[0]))];
  const ys = [...(anchor ? [anchor.y] : []), ...strokes.flatMap((s) => s.points.map((p) => p[1]))];
  if (xs.length === 0) return null;
  const least = (list: readonly number[]): number => list.reduce((a, b) => Math.min(a, b), Infinity);
  const most = (list: readonly number[]): number => list.reduce((a, b) => Math.max(a, b), -Infinity);
  const [x0, x1, y0, y1] = [least(xs), most(xs), least(ys), most(ys)];
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, height: Math.max(PLAN, 1.5 * Math.max(x1 - x0, y1 - y0)), z: elevation(layerId) };
}

/**
 * An id as the Guid BCF needs, the same each time, so a file sent twice updates its issues instead of doubling them.
 * The server's ids are 16 random bytes in base64url, which are a Guid's bytes; any other text is hashed to 16. `salt`
 * gives another Guid from the same id.
 */
export function guidOf(id: string, salt = 0): string {
  const bytes = new Uint8Array(16);
  const said = /^[\w-]{22}$/.test(id) ? atob(`${id.replace(/-/g, "+").replace(/_/g, "/")}==`) : "";
  if (said.length === 16) for (let i = 0; i < 16; i++) bytes[i] = said.charCodeAt(i);
  else {
    for (let k = 0; k < 4; k++) {
      let h = (0x811c9dc5 ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0;
      for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
      for (let i = 0; i < 4; i++) bytes[4 * k + i] = h >>> (8 * i);
    }
  }
  bytes[15] ^= salt;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/** A redline as the view's lines, in metres: points nearer than `step` mm to the last are passed over, its end kept. */
function linesOf(s: Stroke, z: number, step: number): [Vec3, Vec3][] {
  const out: [Vec3, Vec3][] = [];
  let last = s.points[0];
  s.points.forEach((p, i) => {
    const gap = Math.hypot(p[0] - last[0], p[1] - last[1]);
    if (gap === 0 || (gap < step && i < s.points.length - 1)) return;
    out.push([
      [last[0] / MM, last[1] / MM, z / MM],
      [p[0] / MM, p[1] / MM, z / MM],
    ]);
    last = p;
  });
  return out;
}

function viewpointOf(t: Thread, o: BcfNotes): Viewpoint | null {
  const guid = guidOf(t.root.id, 1);
  const { anchor, strokes } = t.root;
  if (anchor?.kind === "3d") {
    const from = o.from && Math.hypot(...o.from) > 1 ? o.from : FROM;
    const far = Math.hypot(...from);
    const direction: Vec3 = [-from[0] / far, -from[1] / far, -from[2] / far];
    const flat = Math.hypot(direction[0], direction[1]);
    // square to the direction; looking straight up or down, north is up
    const up: Vec3 = flat < 1e-6 ? [0, 1, 0] : [(-direction[2] * direction[0]) / flat, (-direction[2] * direction[1]) / flat, flat];
    const position: Vec3 = [(anchor.x + from[0]) / MM, (anchor.y + from[1]) / MM, (anchor.z + from[2]) / MM];
    return { guid, camera: { kind: "perspective", position, direction, up, fieldOfView: 60 }, selected: [], colorings: [], lines: [], clippingPlanes: [] };
  }
  const spot = planSpot(anchor, strokes, o.elevation);
  if (!spot) return null;
  const at: Vec3 = [spot.x / MM, spot.y / MM, (spot.z + CUT) / MM];
  return {
    guid,
    camera: { kind: "orthogonal", position: at, direction: [0, 0, -1], up: [0, 1, 0], viewToWorldScale: spot.height / MM },
    selected: [],
    colorings: [],
    lines: strokes.flatMap((s) => linesOf(s, spot.z, spot.height / 1000)),
    // the arrow points at the side taken away: what is over the cut
    clippingPlanes: [{ location: at, direction: [0, 0, 1] }],
  };
}

/** The threads as a BCF file's topics, in their order. */
export function critBcf(o: BcfNotes): BcfFile {
  const topics = o.threads.map((t): BcfTopic => {
    const r = t.root;
    const viewpoint = viewpointOf(t, o);
    const said = (body: string, audio: Thread["root"]["audio"]): string => [body.trim(), audio ? `Voice note, ${clock(audio.durationMs)}.` : ""].filter((p) => p !== "").join("\n\n");
    const title = firstLine(r.body) || `${r.strokes.length > 0 ? "Redline" : r.audio ? "Voice note" : "Comment"} ${t.number}`;
    const text = said(r.body, r.audio);
    const last = t.replies.at(-1);
    return {
      guid: guidOf(r.id),
      title,
      type: "Issue",
      status: r.resolved ? "Closed" : "Open",
      index: t.number,
      labels: [],
      creationDate: r.createdAt,
      creationAuthor: r.authorName,
      ...(last ? { modifiedDate: last.createdAt, modifiedAuthor: last.authorName } : {}),
      // a one-line comment is its title
      ...(text && text !== title ? { description: text } : {}),
      referenceLinks: [],
      relatedTopics: [],
      documents: [],
      files: o.model ? [{ filename: o.model, isExternal: true }] : [],
      comments: t.replies.map((c) => ({ guid: guidOf(c.id), date: c.createdAt, author: c.authorName, text: said(c.body, c.audio) })),
      viewpoints: viewpoint ? [viewpoint] : [],
    };
  });
  return { version: "2.1", project: { id: guidOf(o.fileId), name: o.title }, topics, skipped: {} };
}
