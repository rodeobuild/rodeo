// Where the user is, for the agent and for the chat: the objects they have selected, each said in
// a line (what it is, its name, class and layer, its size and place in plan), and what the editor
// shows (the plan's box, or the 3D view's eye and what it looks at). The planner is told it at the
// end of each message (prompt.ts stateNote), so "this", "these walls" and "what I'm looking at" mean
// something to it without a call to find out; the chat shows the same selection as a chip in the
// message box, and names an object wherever the agent's answer points at one.

import type { DrawingRef } from "../../app/ext.ts";
import type { BBox, VwxDocument } from "@rodeo.build/vwx";

/** how many selected objects are said one by one; past that, the rest are counted */
export const SELECTION_LINES = 12;

/** One object as the agent is told of it. */
export interface ObjectNote {
  readonly id: string;
  /** what it is: its type's name ("Rectangle", "Wall", "Extrude") */
  readonly type: string;
  readonly name?: string;
  /** its class, when it isn't None */
  readonly class?: string;
  readonly layer?: string;
  /** its width and height in plan, world mm */
  readonly size?: readonly [number, number];
  /** the middle of it in plan, world mm */
  readonly at?: readonly [number, number];
}

/** Where object `id` lies in plan: its own box, or for a group, symbol or other container, the box round what is in it. */
export function planBounds(doc: VwxDocument, id: string, depth = 0): BBox | null {
  const o = doc.object(id);
  if (!o || depth > 32) return null;
  let box: BBox | null = o.shape?.bbox ?? o.bounds ?? null;
  if (o.shape === null || o.kind === "group" || o.kind === "symbol") {
    for (const child of doc.objects(o.layerId)) {
      if (child.parentId === id) box = union(box, planBounds(doc, child.id, depth + 1));
    }
  }
  return box;
}

/** The box round objects `ids` in plan, or null when none has a place there. */
export function planBoundsOf(doc: VwxDocument, ids: readonly string[]): BBox | null {
  let box: BBox | null = null;
  for (const id of ids) box = union(box, planBounds(doc, id));
  return box;
}

function union(a: BBox | null, b: BBox | null): BBox | null {
  if (!a || !b) return a ?? b;
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

/** What object `id` is, or null when the drawing has none. */
export function objectNote(doc: VwxDocument, id: string): ObjectNote | null {
  const o = doc.object(id);
  if (!o) return null;
  const b = planBounds(doc, id);
  const layer = doc.layers().find((l) => l.id === o.layerId)?.name;
  return {
    id,
    type: o.typeName,
    ...(o.name ? { name: o.name } : {}),
    ...(o.className && o.className !== "None" ? { class: o.className } : {}),
    ...(layer ? { layer } : {}),
    ...(b ? { size: [Math.round(b.x1 - b.x0), Math.round(b.y1 - b.y0)] as const, at: [Math.round((b.x0 + b.x1) / 2), Math.round((b.y0 + b.y1) / 2)] as const } : {}),
  };
}

/** What the chat calls object `id`: the name it was given, else what it is; null when the drawing has none. */
export function objectLabel(doc: VwxDocument, id: string): string | null {
  const o = doc.object(id);
  return o ? o.name || o.typeName : null;
}

/** The selection in a word or two, for its chip: one object by its name or kind, several by their count. */
export function selectionLabel(doc: VwxDocument, ids: readonly string[]): string {
  if (ids.length === 1) return objectLabel(doc, ids[0]) ?? "1 object";
  return `${ids.length} objects`;
}

/** What kinds of object `ids` are and how many of each, most first ("4 × Wall, 2 × Door"), for the chip's tooltip. */
export function selectionKinds(doc: VwxDocument, ids: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const type = doc.object(id)?.typeName;
    if (type) counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([type, n]) => (n > 1 ? `${n} × ${type}` : type))
    .join(", ");
}

/** An object in one line, for a model: its id, what it is, and what else is known of it. */
export function objectLine(n: ObjectNote): string {
  return [
    `${n.id} ${n.type}${n.name ? ` ${JSON.stringify(n.name)}` : ""}`,
    n.class ? `class ${JSON.stringify(n.class)}` : "",
    n.layer ? `layer ${JSON.stringify(n.layer)}` : "",
    n.size && n.at ? `${n.size[0]} × ${n.size[1]} mm at (${n.at[0]}, ${n.at[1]})` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * The selection of drawing `d` for a model: how many objects, and the first few in a line each.
 * `ids` gives the objects when they aren't the drawing's selection as it stands (a message that
 * carries the selection it was written with).
 */
export function selectionNote(d: DrawingRef, ids: readonly string[] = [...d.selection()]): string {
  if (!ids.length) return "Nothing is selected.";
  const doc = d.session.doc;
  const lines = ids
    .slice(0, SELECTION_LINES)
    .map((id) => objectNote(doc, id))
    .filter((n): n is ObjectNote => n !== null)
    .map((n) => `- ${objectLine(n)}`);
  const more = ids.length - lines.length;
  return `The user has ${ids.length === 1 ? "1 object" : `${ids.length} objects`} selected (what they mean by "this" or "these"):\n${lines.join("\n")}${more > 0 ? `\n- and ${more} more (editor state lists every id)` : ""}`;
}
