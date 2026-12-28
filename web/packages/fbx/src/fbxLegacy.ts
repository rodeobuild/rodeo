// FBX before 6000 (3000, 5000, 5800: Motion Builder's and the FBX SDK's early files) has no Objects or Connections:
// each Model is at the top with its mesh and materials in it, names its children, and keeps its transform as the
// defaults of animation channels, in itself or in the take. legacyScene turns that into the FBX 6 shape the reader
// knows. rust/src/legacy.rs does the same.

import type { Node } from "./read.ts";

const pick = (list: readonly Node[], name: string): Node | undefined => list.find((n) => n.name === name);
const record = (name: string, props: Node["props"], children: Node[] = []): Node => ({ name, props, children });

/** A Channel "Transform" record's defaults as the three Lcl properties, the ones it gives. */
function transformOf(channel: Node | undefined): Node[] {
  const out: Node[] = [];
  const parts = [["T", "Lcl Translation", 0], ["R", "Lcl Rotation", 0], ["S", "Lcl Scaling", 1]] as const;
  for (const [letter, name, rest] of parts) {
    const c = channel?.children.find((x) => x.name === "Channel" && x.props[0] === letter);
    if (!c) continue;
    const values = ["X", "Y", "Z"].map((axis) => {
      const v = pick(c.children.find((x) => x.name === "Channel" && x.props[0] === axis)?.children ?? [], "Default")?.props[0];
      return typeof v === "number" || typeof v === "bigint" ? Number(v) : rest;
    });
    out.push(record("Property", [name, name, "A", ...values]));
  }
  return out;
}

const transformChannel = (n: Node): Node | undefined => n.children.find((c) => c.name === "Channel" && c.props[0] === "Transform");

/** The top records of a file before 6000 as FBX 6's Objects and Connections, or undefined for any other file. */
export function legacyScene(top: readonly Node[]): Node[] | undefined {
  if (pick(top, "Objects")) return undefined;
  const models = top.filter((n) => n.name === "Model" && typeof n.props[0] === "string");
  if (!models.some((m) => pick(m.children, "Vertices"))) return undefined;
  // the take in use, whose channels hold the transforms a model does not keep itself
  const takes = pick(top, "Takes")?.children ?? [];
  const current = pick(takes, "Current")?.props[0];
  const all = takes.filter((t) => t.name === "Take");
  const take = all.find((t) => t.props[0] === current) ?? all[0];
  const taken = new Map<string, Node>();
  for (const m of take?.children ?? []) if (m.name === "Model") taken.set(String(m.props[0]), m);

  const objects: Node[] = [];
  const connections: Node[] = [];
  for (const m of models) {
    const name = String(m.props[0]);
    const own = transformChannel(m) ?? (taken.has(name) ? transformChannel(taken.get(name) as Node) : undefined);
    const children = m.children.filter((c) => c.name !== "Material");
    const properties = transformOf(own);
    // a light says so in its Type, with its properties as records of the model
    const light = pick(m.children, "Type")?.props[0] === "Light";
    if (light) {
      // and aims along its -Z: the turn FBX 6 writes as the light's PostRotation (the same 3ds Max scene both ways)
      properties.push(record("Property", ["PostRotation", "Vector3D", "A", -90, 0, 0]));
      for (const key of ["LightType", "CastLight", "Color", "Intensity", "ConeAngle"]) {
        const given = pick(m.children, key)?.props;
        if (given) properties.push(record("Property", [key, key, "A", ...given]));
      }
    }
    children.push(record("Properties60", [], properties));
    const assignation = pick(m.children, "MaterialAssignation")?.props[0];
    const each = pick(m.children, "Materials");
    if (each) children.push(record("LayerElementMaterial", [], [record("MappingInformationType", [assignation ?? "AllSame"]), record("Materials", each.props)]));
    objects.push(record("Model", light ? [name, "Light"] : m.props, children));
    let k = 0;
    for (const mat of m.children) {
      if (mat.name !== "Material") continue;
      const id = `Material ${k++} of ${name}`;
      const values: Node[] = [];
      const diffuse = pick(mat.children, "Diffuse")?.props;
      if (diffuse) values.push(record("Property", ["DiffuseColor", "Color", "A", ...diffuse]));
      const alpha = pick(mat.children, "Alpha")?.props;
      if (alpha) values.push(record("Property", ["Opacity", "double", "A", ...alpha]));
      objects.push(record("Material", [id], [record("Properties60", [], values)]));
      connections.push(record("Connect", ["OO", id, name]));
    }
    for (const child of pick(m.children, "Children")?.props ?? []) connections.push(record("Connect", ["OO", String(child), name]));
  }
  return [record("Objects", [], objects), record("Connections", [], connections)];
}
