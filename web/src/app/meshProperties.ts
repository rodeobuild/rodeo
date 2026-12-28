// A mesh model's property sets as records on its meshes, shared by the editor's import (meshImport.ts) and the
// converter (convert/place.ts), so that a file converted without the editor keeps what the editor keeps.
import type { EditSession } from "@rodeo.build/vwx";
import type { MeshPart } from "@rodeo.build/format";
import type { IfcExtras } from "@rodeo.build/ifc/read";
import { IFC_WHOLE_SET, ifcIdentityProperties, ifcWholeProperties } from "@rodeo.build/ifc/ifcIdentity";
import type { Property, PropertySets } from "@rodeo.build/vwx/building";
import type { MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { propertyRecords } from "./buildingWrite.ts";

const MESH_TYPE = 40;

/** A part's property sets, where its reader gave them (an IFC element's, as `extras.ifc.psets`). */
export function propertiesOf(p: MeshPart): PropertySets | undefined {
  // a STEP part's sets (its product's properties, validation properties and PMI) are shown as they are
  const stepSets = (p.extras as { step?: { sets?: PropertySets } } | undefined)?.step?.sets;
  if (stepSets) return { ...stepSets };
  // a reader's own property sets, shown as they are (an AVEVA group's .att attributes)
  const ownSets = (p.extras as { sets?: PropertySets } | undefined)?.sets;
  if (ownSets) return { ...ownSets };
  const ifc = (p.extras as { ifc?: Partial<IfcExtras> } | undefined)?.ifc;
  if (!ifc) return undefined;
  // first its identity, the GlobalId, class, name, description, ObjectType, PredefinedType and Tag (ifcIdentity.ts), which the
  // IFC writer takes back (packages/ifc/src/write.ts), so a model written out again names its elements as the file did and a BCF
  // issue's components can be found; a file's own set named "IFC" wins
  const own = ifc.psets ?? {};
  const sets: PropertySets = ifc.globalId && !("IFC" in own) ? { IFC: ifcIdentityProperties(ifc) } : {};
  // the whole the element is a part of when that whole has no body of its own (a roof's slabs, a stair's flights, a
  // curtain wall's panels), which the IFC writer writes back once as the whole with its parts under it
  if (ifc.whole && !(IFC_WHOLE_SET in own)) sets[IFC_WHOLE_SET] = ifcWholeProperties(ifc.whole);
  Object.assign(sets, own);
  // an IFC element's materials and classifications are relations, not property sets; they show the same way
  const named = (base: string): string => (base in sets ? `IFC ${base}` : base);
  // a few fixed fields, so every element's record has the same short form however many layers it has
  const material: Property[] = [];
  if (ifc.materialSet) material.push({ name: "Material set", kind: "text", value: ifc.materialSet });
  if (ifc.materials?.length) material.push({ name: "Materials", kind: "text", value: ifc.materials.join(", ") });
  if (ifc.layers?.length) {
    const mm = (v: number): string => `${+v.toFixed(1)} mm`;
    material.push({ name: "Layers", kind: "text", value: ifc.layers.map((l) => `${l.material} ${mm(l.thickness)}`).join("; ") });
    material.push({ name: "Thickness", kind: "length", value: ifc.layers.reduce((t, l) => t + l.thickness, 0) });
  }
  if (material.length) sets[named("Material")] = material;
  if (ifc.classifications?.length) {
    const seen = new Map<string, number>();
    sets[named("Classification")] = ifc.classifications.map((c) => {
      const base = c.system || "Classification";
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return { name: n > 1 ? `${base} ${n}` : base, kind: "text", value: c.name ? `${c.code} ${c.name}` : c.code };
    });
  }
  return Object.keys(sets).length ? sets : undefined;
}

/**
 * The property sets of `placed` (the parts with faces, in the order their meshes were made) as records on
 * those meshes, the ones in the group `top` holds, in document order. Nothing is attached when the meshes
 * can't be paired with the parts one to one.
 */
export function carryProperties(s: EditSession, layerId: string, top: string | readonly string[], placed: readonly MeshPart[]): void {
  const sets = placed.map(propertiesOf);
  if (!sets.some(Boolean)) return;
  const tops = new Set(typeof top === "string" ? [top] : top);
  const inTop = (id: string | null): boolean => {
    for (let at = id; at; at = s.doc.object(at)?.parentId ?? null) if (tops.has(at)) return true;
    return false;
  };
  const meshes = s.doc.objects(layerId).filter((o) => o.type === MESH_TYPE && (tops.has(o.id) || inTop(o.parentId)));
  attachSets(s, meshes.map((m) => m.id), sets);
}

/**
 * carryProperties for the meshes an add made (`meshes`, in the order of `placed`): the layer is not searched for them, which
 * made the object index build and patch after the add (it is kept as before by the same records).
 */
export function carryPropertiesOf(s: EditSession, meshes: readonly string[], placed: readonly MeshPart[]): void {
  const sets = placed.map(propertiesOf);
  if (!sets.some(Boolean)) return;
  attachSets(s, meshes, sets);
}

/** The property sets of each mesh in `meshes` as records on it, in one change; nothing when the meshes and sets don't pair one to one. */
function attachSets(s: EditSession, meshes: readonly string[], sets: readonly (PropertySets | undefined)[]): void {
  if (meshes.length !== sets.length) return;
  const records = propertyRecords(s, sets.filter((x): x is PropertySets => !!x), false);
  meshes.forEach((id, i) => {
    const set = sets[i];
    if (set) records.carry(id, set);
  });
  records.attach();
}


/** A tree node's parts, depth first: its own, then each group's in order (the order addMeshModel places them). */
export function treeParts(n: MeshTreeNode): MeshPart[] {
  return [...n.parts, ...n.groups.flatMap(treeParts)];
}
