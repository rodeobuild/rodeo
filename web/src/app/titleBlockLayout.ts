// The editable title block. The Title Block tool keeps one symbol definition, Title Block Layout, holding
// the block's parts at paper size; a placed block is a group of copies of those parts, scaled and moved to
// where it was placed, tagged with a Rodeo Title Block record (its Layout, its point and its scale). Texts
// linked to project or sheet data (textFields.ts) carry their links into each copy, so each copy resolves
// against the sheet it is on. Edit Title Block Layout opens the definition in the symbol editor; leaving it
// draws every tagged block again from the definition (rebuildTitleBlocks), in one undo step.
// Kept free of the DOM so it runs under Node (titleBlockLayout.check.ts).

import type { EditSession, NewShape, ObjectInfo, Pt, VwxDocument } from "@rodeo.build/vwx";
import { DRAWING_STAMP, linkName, linkOf, setTextLink, titleBlockLinks } from "./textFields.ts";
import { formatNamed } from "./titleBlockData.ts";

/** the definition the title block is drawn from, by this name in Resources */
export const LAYOUT = "Title Block Layout";
/** the record a placed title block group carries */
export const TAG = "Rodeo Title Block";
const LAYOUT_FIELD = "Layout";
const X = "X";
const Y = "Y";
const SCALE = "Scale";

/** The name index of the Title Block Layout definition, or null when the drawing has none. */
export function layoutIndex(doc: VwxDocument): number | null {
  return doc.symbolDefs().find((d) => d.name === LAYOUT)?.index ?? null;
}

/** The title block group `id` is, or the one it is inside: its id; null when it is in none. */
export function titleBlockOf(doc: VwxDocument, id: string): string | null {
  let cur: string | null = id;
  while (cur) {
    if (doc.records(cur).some((r) => !r.parametric && r.name === TAG)) return cur;
    cur = doc.object(cur)?.parentId ?? null;
  }
  return null;
}

/** A text inside a title block, or inside the layout being edited (`editing` is that definition's index). */
export function inTitleBlock(doc: VwxDocument, id: string, editing: number | null): boolean {
  if (titleBlockOf(doc, id)) return true;
  const o = doc.object(id);
  return editing !== null && o !== null && o.kind === "text" && editing === layoutIndex(doc);
}

/**
 * Makes the layout definition from `ids` (the block's parts, drawn at paper size on `layerId`), then takes
 * the instance it leaves behind out of the drawing. Texts linked to data are linked first, so they are in
 * the definition with their links. Returns the definition's index.
 */
export function makeLayout(s: EditSession, ids: readonly string[]): number {
  const inst = s.createSymbol([...ids], LAYOUT, { x: 0, y: 0 });
  s.deleteObjects([inst]);
  const index = layoutIndex(s.doc);
  if (index === null) throw new Error("the title block layout was not made");
  nameLinks(s, index);
  return index;
}

/**
 * Sets each linked text of the layout to its parameter's name, so it can be seen and picked there: the
 * layout is on no sheet, and a sheet's value there is blank. Returns how many it set. Run it inside a batch.
 */
export function nameLinks(s: EditSession, index: number): number {
  const editing = s.doc.openSymbol(index);
  if (!editing) return 0;
  try {
    const todo = s.doc.objects(editing).flatMap((o) => {
      const key = o.shape?.kind === "text" ? linkOf(s.doc, o.id) : null;
      return key && o.shape?.text !== linkName(key) ? [{ id: o.id, text: linkName(key) }] : [];
    });
    for (const t of todo) s.setText(t.id, t.text);
    return todo.length;
  } finally {
    s.doc.openSymbol(null);
  }
}

/** A layout object's shape moved and scaled onto a placement: paper points at `at`, paper sizes times `scale`. */
function placed(o: ObjectInfo, at: Pt, scale: number): NewShape | null {
  const sh = o.shape;
  if (!sh) return null;
  const to = (q: Pt): Pt => ({ x: at.x + q.x * scale, y: at.y + q.y * scale });
  if (sh.kind === "text") {
    return { kind: "text", at: to(sh.anchor ?? { x: 0, y: 0 }), text: sh.text || " ", height: (sh.textSize ?? 0) * scale, hAlign: sh.hAlign, vAlign: sh.vAlign, angle: sh.textAngle };
  }
  if (sh.points.length < 2) return null;
  return { kind: sh.closed ? "polygon" : "polyline", points: sh.points.map(to), closed: sh.closed } as NewShape;
}

/**
 * Draws a copy of the layout at `at`, sizes times `scale` (the layer's scale), on `layerId`: its objects
 * grouped and tagged. Each copy's text takes the link its layout text has, resolved against this sheet.
 * Returns the group's id. Run it inside a batch.
 */
export function placeTitleBlock(s: EditSession, layerId: string, index: number, at: Pt, scale: number): string {
  // the layout's objects with their links: they are read while the definition is open (symbolObjects leaves links out)
  const editing = s.doc.openSymbol(index);
  if (!editing) throw new Error("the title block layout is not there");
  let objects: ObjectInfo[];
  let keys: (string | null)[];
  try {
    objects = s.doc.objects(editing);
    keys = objects.map((o) => linkOf(s.doc, o.id));
  } finally {
    s.doc.openSymbol(null);
  }
  const ids: string[] = [];
  objects.forEach((o, i) => {
    const shape = placed(o, at, scale);
    if (!shape) return;
    const id = s.addObject(layerId, shape, o.classIndex, o.attrs ?? undefined);
    ids.push(id);
    const key = keys[i];
    if (key) setTextLink(s, id, key);
  });
  if (ids.length === 0) throw new Error("the title block layout has nothing to draw");
  const group = ids.length === 1 ? ids[0] : s.groupObjects(ids);
  const fmt =
    formatNamed(s.doc, TAG) ??
    s.createRecordFormat(TAG, [
      { name: LAYOUT_FIELD, kind: "text", value: LAYOUT },
      { name: X, kind: "number", value: 0 },
      { name: Y, kind: "number", value: 0 },
      { name: SCALE, kind: "number", value: 1 },
    ]);
  s.attachRecords([{ id: group, format: fmt, fields: { [LAYOUT_FIELD]: LAYOUT, [X]: at.x, [Y]: at.y, [SCALE]: scale } }]);
  return group;
}

/**
 * Draws every placed title block of definition `index` again from the definition, each where it was
 * placed and at its scale. Returns how many were drawn again. Run it inside a batch, then relink.
 */
export function rebuildTitleBlocks(s: EditSession, index: number): number {
  if (s.doc.symbolDefs().find((d) => d.index === index)?.name !== LAYOUT) return 0;
  const blocks: { id: string; layerId: string; at: Pt; scale: number; name: string }[] = [];
  for (const l of s.doc.layers()) {
    for (const o of s.doc.objects(l.id)) {
      if (o.parentId !== null || o.kind !== "group") continue;
      const rec = s.doc.records(o.id).find((r) => !r.parametric && r.name === TAG);
      if (!rec) continue;
      const f = (n: string): number => Number(rec.fields.find((x) => x.name === n)?.value ?? 0);
      blocks.push({ id: o.id, layerId: o.layerId, at: { x: f(X), y: f(Y) }, scale: f(SCALE) || 1, name: o.name ?? "" });
    }
  }
  for (const b of blocks) {
    s.deleteObjects([b.id]);
    const group = placeTitleBlock(s, b.layerId, index, b.at, b.scale);
    if (b.name) s.setObjectName(group, b.name);
  }
  return blocks.length;
}

/**
 * Links the value texts of a block drawn on `ids` (their points as `texts` give them, the block at
 * paper size or the sheet's) to the sheet's data: PROJECT, SHEET TITLE and SHEET. Run it inside a batch.
 */
export function linkDrawnBlock(s: EditSession, layerId: string, ids: readonly string[], texts: readonly { text: string; at: Pt }[], values: Readonly<Record<string, string>>): number {
  const links = titleBlockLinks(texts, values);
  if (links.length === 0) return 0;
  const made = new Set(ids);
  const candidates = s.doc.objects(layerId).filter((o) => o.shape?.kind === "text" && made.has(o.id));
  let n = 0;
  for (const link of links) {
    const hit = candidates.find((o) => {
      const a = o.shape?.anchor;
      return !!a && Math.hypot(a.x - link.at.x, a.y - link.at.y) < 0.5;
    });
    if (hit) {
      setTextLink(s, hit.id, link.key);
      n++;
    }
  }
  return n;
}

/** Whether a text's link is the Drawing Stamp. */
export function isStamp(key: string | null): boolean {
  return key === DRAWING_STAMP;
}
