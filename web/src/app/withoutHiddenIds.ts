// `doc` with some objects left out, as exports see the drawing: the hidden ones and what they hold, in its objects and its 3D
// model (hiddenObjects.ts names them for the open drawing). Pure: a drawing export in a worker (drawingWrite.worker.ts) makes the
// same view from the ids the page hands over.

import type { ObjectInfo, VwxDocument } from "@rodeo.build/vwx/types";

/** `doc` as the drawing with the objects `hidden` (their ids) left out, and what they hold. */
export function withoutHiddenIds(doc: VwxDocument, hidden: ReadonlySet<string>): VwxDocument {
  // the module's PDF exports read its own copy of the drawing, hidden objects and all: the ids go with the call, and the module
  // leaves them out (pdf_write/gather.rs). SVG, DXF and the rest stay with the TypeScript, which reads objects() below.
  const hiddenIds = [...hidden];
  const known = new Map<string, boolean>();
  const isHidden = (o: ObjectInfo): boolean => {
    let v = known.get(o.id);
    if (v === undefined) {
      const parent = o.parentId === null ? null : doc.object(o.parentId);
      v = hidden.has(o.id) || (parent !== null && isHidden(parent));
      known.set(o.id, v);
    }
    return v;
  };
  return new Proxy(doc, {
    get(target, prop) {
      if (prop === "objects") return (layerId: string) => target.objects(layerId).filter((o) => !isHidden(o));
      // the one-shot PDF routes (pdf's write.ts, HIDDEN_IDS) read the drawing's records themselves, so they take the ids here
      if (prop === "exportHiddenIds") return hiddenIds;
      if (prop === "model3d") return () => target.model3d().filter((m) => !hidden.has(m.objectId));
      if (prop === "pointClouds") return () => target.pointClouds().filter((c) => !hidden.has(c.objectId) && !hidden.has(c.cloudId));
      if (prop === "exportPdfHeld") {
        const f = Reflect.get(target, prop, target) as ((opts: object) => unknown) | undefined;
        return typeof f === "function" ? (opts: object) => f.call(target, { ...opts, hidden: hiddenIds }) : undefined;
      }
      if (prop === "layersPageHeld") {
        const f = Reflect.get(target, prop, target) as ((ids: readonly string[], scale: number, warmOnly: boolean, hidden: readonly string[]) => unknown) | undefined;
        return typeof f === "function" ? (ids: readonly string[], scale: number, warmOnly: boolean) => f.call(target, ids, scale, warmOnly, hiddenIds) : undefined;
      }
      // the warm-up of the PDF and page exports holds no hidden objects' answer, so it is the same with or without them
      if (prop === "warmHeldExport") {
        const f = Reflect.get(target, prop, target) as ((kind: string, layerIds?: readonly string[]) => unknown) | undefined;
        return typeof f === "function" ? (kind: string, layerIds?: readonly string[]) => (kind === "pdf" || kind === "page" ? f.call(target, kind, layerIds) : undefined) : undefined;
      }
      // the DXF and SVG held exports are not routed for a drawing with hidden objects: the TypeScript makes them
      if (prop === "exportSvgHeld" || prop === "exportDxfHeld") return undefined;
      const v: unknown = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}
