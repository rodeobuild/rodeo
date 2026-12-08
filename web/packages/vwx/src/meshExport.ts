// What the 3D model writers share (OBJ and glTF, @rodeo.build/obj and @rodeo.build/gltf): the meshes of the layers
// written, and the names their meshes and layers are written under.

import type { Mesh3D, VwxDocument } from "./types.ts";

/** The meshes of `layerIds` with any shaded faces (a triangle at least), in model order. */
export function shadedMeshes(doc: VwxDocument, layerIds: ReadonlySet<string>): Mesh3D[] {
  return doc.model3d().filter((m) => layerIds.has(m.layerId) && m.triangles.length >= 9);
}

/** A name readers accept: the object's own, else its kind, with an id tail so each stays unique. */
export function meshName(doc: VwxDocument, objectId: string): string {
  const o = doc.object(objectId);
  const base = (o?.name || o?.typeName || "Object").replace(/\s+/g, "_");
  return `${base}_${objectId.slice(0, 8)}`;
}

/** A layer's name with its spaces made underscores ("Layer" for one with none). */
export function layerName(doc: VwxDocument, id: string): string {
  return (doc.layers().find((l) => l.id === id)?.name || "Layer").replace(/\s+/g, "_");
}
