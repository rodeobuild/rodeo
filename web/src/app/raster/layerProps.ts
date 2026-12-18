// A Photoshop layer's opacity, fill and blending mode, kept on the object itself in a "Photoshop
// Layer" record, so they save with the drawing (as Vectorworks keeps any record) and come back from a
// PSD and go out to one (features/photoshop). The renderer draws an image object with them
// (renderer.ts drawImage); the Photoshop look's Layers panel shows and sets them.

import type { EditSession, ObjectInfo, RecordFieldSpec } from "@rodeo.build/vwx";
import { blendInfo, type BlendMode } from "@rodeo.build/raster/blend";

/** The record format's name and its fields. */
export const LAYER_FORMAT = "Photoshop Layer";
const FIELDS: readonly RecordFieldSpec[] = [
  { name: "Opacity", kind: "number", value: 100 },
  { name: "Fill", kind: "number", value: 100 },
  { name: "Blend Mode", kind: "text", value: "normal" },
];

export interface LayerProps {
  /** percent, 0–100: the whole layer's */
  readonly opacity: number;
  /** percent, 0–100: the layer's pixels' (Photoshop's Fill, which leaves layer styles as they are) */
  readonly fill: number;
  readonly blend: BlendMode;
}

export const PLAIN: LayerProps = { opacity: 100, fill: 100, blend: "normal" };

type Doc = EditSession["doc"];

let cacheRev: unknown = null;
const cache = new Map<string, LayerProps>();

/**
 * Object `obj`'s opacity, fill and blending mode: its "Photoshop Layer" record's, else PLAIN.
 * `revision` is the scene's; the answers are kept until it changes.
 */
export function layerPropsOf(doc: Doc, obj: ObjectInfo, revision: unknown): LayerProps {
  if (revision !== cacheRev) {
    cache.clear();
    cacheRev = revision;
  }
  const hit = cache.get(obj.id);
  if (hit) return hit;
  const rec = doc.records(obj.id).find((r) => r.name === LAYER_FORMAT);
  let props = PLAIN;
  if (rec) {
    const field = (name: string): string | number | boolean | undefined => rec.fields.find((f) => f.name === name)?.value;
    const pct = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 100);
    props = { opacity: pct(field("Opacity")), fill: pct(field("Fill")), blend: blendInfo(String(field("Blend Mode") ?? "normal")).id };
  }
  cache.set(obj.id, props);
  return props;
}

/** The record format's index in `s`'s drawing, made when it has none yet. Call inside an undo step. */
function formatIn(s: EditSession): number {
  return s.doc.recordFormats().find((f) => f.name === LAYER_FORMAT)?.format ?? s.createRecordFormat(LAYER_FORMAT, [...FIELDS]);
}

/**
 * Sets objects' opacity, fill or blending mode (what `change` names; the rest stay), attaching the
 * record where they have none. Call inside one undo step (attempt / s.batch).
 */
export function setLayerProps(s: EditSession, ids: readonly string[], change: Partial<LayerProps>): void {
  if (!ids.length) return;
  const format = formatIn(s);
  const values = ids.map((id) => {
    const obj = s.doc.object(id);
    const now = obj ? layerPropsOf(s.doc, obj, NaN) : PLAIN;
    const next = { ...now, ...change };
    return { id, fields: { Opacity: next.opacity, Fill: next.fill, "Blend Mode": next.blend } };
  });
  const without = ids.filter((id) => !s.doc.records(id).some((r) => r.name === LAYER_FORMAT));
  if (without.length) s.attachRecords(without.map((id) => ({ id, format, fields: values.find((v) => v.id === id)!.fields })));
  s.setRecordFields(format, values);
  cache.clear();
}
