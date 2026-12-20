// Turns the archive tree (archive.ts) into the component graph: the objects of the definition
// (components, parameters and the special objects such as sliders and panels), their ports, the
// wires between them, the canvas groups and the add-ons the file needs. Nothing is evaluated.
//
// What the files hold, as the census of the corpus showed it:
// - Definition > DefinitionObjects > Object#i: GUID (the component type), Name (the type's name)
//   and Container: InstanceGuid, NickName, Hidden, Attributes (Pivot, Bounds), param_input#i and
//   param_output#i (each with Source items, its Access and Mapping, and PersistentData), plus the
//   special chunks (Slider, PanelProperties, ListItem, and so on).
// - A port's Source#j item holds the InstanceGuid of the output port or object it is wired from.
// - A Group object lists its members as ID#k items on its Container.

import { childChunk, childChunks, GhFormatError, itemOf, type GhChunk, type GhItem, type GhItemValue } from "./archive.ts";
import { parseGh } from "./gh.ts";
import { portFrom } from "./supplement.ts";

export interface GhDefinition {
  name: string;
  pluginVersion: string | null;
  objects: GhObject[];
  wires: GhWire[];
  groups: GhGroup[];
  libraries: { name: string; id: string; version: string; author: string }[];
}

export interface GhObject {
  id: string;
  typeId: string;
  typeName: string;
  nickname: string;
  kind: "component" | "param" | "slider" | "panel" | "toggle" | "button" | "valuelist" | "colour" | "script" | "cluster" | "group" | "scribble" | "relay" | "other";
  at: { x: number; y: number } | null;
  inputs: GhPort[];
  outputs: GhPort[];
  slider?: { min: number; max: number; value: number; digits: number; integer: boolean };
  text?: string;
  toggle?: boolean;
  choices?: { name: string; expression: string; selected: boolean }[];
  script?: { language: "python" | "csharp" | "vb"; code: string };
  cluster?: GhDefinition;
  /** the colour of a colour swatch, in ARGB parts */
  colour?: { A: number; R: number; G: number; B: number };
  enabled: boolean;
  preview: boolean;
  /** the archive chunk of an object this reader does not turn into fields (kept for later work) */
  raw?: GhChunk;
}

export interface GhPort {
  id: string;
  name: string;
  nickname: string;
  access: "item" | "list" | "tree";
  sources: string[];
  values: GhValue[];
  modifiers: { flatten: boolean; graft: boolean; reverse: boolean; simplify: boolean; expression: string | null };
}

export interface GhWire {
  from: string;
  to: string;
}

export interface GhValue {
  path: number[];
  type: string;
  value: unknown;
}

export interface GhGroup {
  id: string;
  name: string;
  nickname: string;
  colour: { A: number; R: number; G: number; B: number } | null;
  members: string[];
}

/** The GH type label a persistent item is named with, mapped to the names the graph uses. */
const LABEL_TYPES: Record<string, string> = {
  Coordinate: "point",
  Interval: "interval",
  string: "text",
  null_string: "text",
  ON_Data: "geometry",
  RefID: "guid",
  diffuse: "colour",
  ambient: "colour",
  emission: "colour",
  specular: "colour",
  color: "colour",
  Plane: "plane",
  Line: "line",
  Size: "size",
  Integer: "integer",
};

/** The type a persistent item is stored as: its GH label, or "integer" for an int32 "number". */
function valueType(item: GhItem): string {
  if (item.name === "number" && item.code === 3) return "integer";
  return Object.hasOwn(LABEL_TYPES, item.name) ? LABEL_TYPES[item.name] : item.name;
}

function text(c: GhChunk, name: string, fallback = ""): string {
  const it = itemOf(c, name);
  return typeof it?.value === "string" ? it.value : fallback;
}

function num(c: GhChunk | undefined, name: string, fallback: number): number {
  const it = c && itemOf(c, name);
  return typeof it?.value === "number" ? it.value : fallback;
}

function flag(c: GhChunk, name: string, fallback: boolean): boolean {
  const it = itemOf(c, name);
  return typeof it?.value === "boolean" ? it.value : fallback;
}

function pointOf(c: GhChunk | undefined): { x: number; y: number } | null {
  const it = c && itemOf(c, "Pivot");
  const v = it?.value as Record<string, number> | undefined;
  return v && typeof v.X === "number" && typeof v.Y === "number" ? { x: v.X, y: v.Y } : null;
}

function argbOf(v: GhItemValue | undefined): { A: number; R: number; G: number; B: number } | null {
  if (!v || typeof v !== "object" || v instanceof Uint8Array) return null;
  const r = v as Record<string, number>;
  return typeof r.A === "number" ? { A: r.A, R: r.R, G: r.G, B: r.B } : null;
}

/** Path text "{0;1}" as indexes. */
function pathOf(text: string): number[] {
  const body = text.replace(/[{}\s]/g, "");
  if (body === "") return [];
  return body.split(";").map((p) => Number(p));
}

/** The persistent values of a parameter or a floating parameter's container. */
function valuesOf(parent: GhChunk | undefined): GhValue[] {
  const pd = parent && childChunk(parent, "PersistentData");
  if (!pd) return [];
  const out: GhValue[] = [];
  for (const branch of childChunks(pd, "Branch")) {
    const path = pathOf(text(branch, "Path"));
    for (const item of childChunks(branch, "Item")) {
      const first = item.items[0];
      if (!first) continue;
      out.push({ path, type: valueType(first), value: first.value });
    }
  }
  return out;
}

/** Input modifiers and expression of a parameter chunk. */
function modifiersOf(c: GhChunk): GhPort["modifiers"] {
  const mapping = num(c, "Mapping", 0);
  const expression = text(c, "InternalExpression");
  return {
    flatten: mapping === 1,
    graft: mapping === 2,
    reverse: false,
    simplify: mapping === 3 || flag(c, "SimplifyData", false),
    expression: expression === "" ? null : expression,
  };
}

function portOf(c: GhChunk): GhPort {
  const access = num(c, "Access", 0);
  const sources = c.items
    .filter((i) => i.name === "Source")
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((i) => String(i.value));
  return {
    id: text(c, "InstanceGuid"),
    name: text(c, "Name"),
    nickname: text(c, "NickName"),
    access: access === 2 ? "tree" : access === 1 ? "list" : "item",
    sources,
    values: valuesOf(c),
    modifiers: modifiersOf(c),
  };
}

function indexed(chunks: GhChunk[]): GhChunk[] {
  return [...chunks].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
}

function kindOf(typeName: string, c: GhChunk, hasPorts: boolean): GhObject["kind"] {
  if (typeName === "Panel") return "panel";
  if (typeName === "Number Slider") return "slider";
  if (typeName === "Boolean Toggle") return "toggle";
  if (typeName === "Button") return "button";
  if (typeName === "Value List") return "valuelist";
  if (typeName === "Colour Swatch") return "colour";
  if (typeName === "Scribble") return "scribble";
  if (typeName === "Relay") return "relay";
  if (typeName === "Cluster") return "cluster";
  if (typeName === "Group" && itemOf(c, "ID_Count")) return "group";
  if (/Script$/.test(typeName) && (itemOf(c, "CodeInput") || childChunk(c, "ScriptSource") || itemOf(c, "ScriptSource"))) return "script";
  if (!hasPorts && childChunk(c, "PersistentData")) return "param";
  if (!hasPorts && itemOf(c, "ScriptSource")) return "script";
  return hasPorts ? "component" : "other";
}

function scriptOf(typeName: string, c: GhChunk): GhObject["script"] {
  const python = itemOf(c, "CodeInput");
  if (python && typeof python.value === "string") return { language: "python", code: python.value };
  const cs = itemOf(c, "ScriptSource");
  const language = /VB/.test(typeName) ? "vb" : "csharp";
  return { language, code: cs && typeof cs.value === "string" ? cs.value : "" };
}

/**
 * A cluster keeps its definition as a binary archive whose root chunk is "Document": the
 * definition's own chunks sit directly under it. Returns undefined if the archive does not read.
 */
function clusterOf(c: GhChunk): GhDefinition | undefined {
  const doc = itemOf(c, "ClusterDocument");
  if (!doc || !(doc.value instanceof Uint8Array)) return undefined;
  try {
    return toDefinitionFromRoot(parseGh(doc.value), "cluster");
  } catch (e) {
    if (e instanceof GhFormatError) return undefined;
    throw e;
  }
}

/** The graph of one archive tree. `name` is the definition's name. */
export function toDefinition(root: GhChunk, name: string): GhDefinition {
  return toDefinitionFromRoot(root, name);
}

function toDefinitionFromRoot(root: GhChunk, name: string): GhDefinition {
  // a top-level file keeps its definition under "Definition"; a cluster's archive is the definition itself
  const def = root.name === "Document" ? root : childChunk(root, "Definition");
  if (!def) throw new GhFormatError("the Grasshopper archive has no Definition chunk");

  const pvValue = itemOf(def, "plugin_version")?.value;
  const pluginVersion =
    pvValue && typeof pvValue === "object" && !(pvValue instanceof Uint8Array) && "Major" in pvValue
      ? `${pvValue.Major}.${pvValue.Minor}.${pvValue.Revision}`
      : null;

  const objects: GhObject[] = [];
  const wires: GhWire[] = [];
  const groups: GhGroup[] = [];
  const objectsChunk = childChunk(def, "DefinitionObjects");
  const objectList = objectsChunk ? indexed(childChunks(objectsChunk, "Object")) : [];

  for (const o of objectList) {
    const typeId = text(o, "GUID");
    const typeName = text(o, "Name");
    const c = childChunk(o, "Container");
    if (!c) throw new GhFormatError(`the object ${typeName} has no Container`);
    // ports are param_input/param_output chunks, or, for some components (C# and VB scripts, Merge, the newer
    // components), a ParameterData chunk holding InputParam/OutputParam chunks: read both the same way
    const pdata = childChunks(c, "param_input").length + childChunks(c, "param_output").length > 0 ? undefined : childChunk(c, "ParameterData");
    const byIndex = (a: GhChunk, b: GhChunk) => (a.index ?? 0) - (b.index ?? 0);
    const inputs = pdata ? childChunks(pdata, "InputParam").sort(byIndex).map(portFrom) : indexed(childChunks(c, "param_input")).map(portOf);
    const outputs = pdata ? childChunks(pdata, "OutputParam").sort(byIndex).map(portFrom) : indexed(childChunks(c, "param_output")).map(portOf);
    const hasPorts = childChunks(c, "param_input").length + childChunks(c, "param_output").length > 0 || pdata !== undefined;
    const id = text(c, "InstanceGuid");
    const kind = kindOf(typeName, c, hasPorts);
    const obj: GhObject = {
      id,
      typeId,
      typeName,
      nickname: text(c, "NickName"),
      kind,
      at: pointOf(childChunk(c, "Attributes")),
      inputs,
      outputs,
      enabled: flag(c, "Enabled", true),
      preview: !flag(c, "Hidden", false),
    };

    // a floating parameter is its own output: its persistent values sit on its container
    if (kind === "param") {
      obj.outputs = [
        {
          id,
          name: text(c, "Name"),
          nickname: text(c, "NickName"),
          access: "item",
          sources: [],
          values: valuesOf(c),
          modifiers: { flatten: false, graft: false, reverse: false, simplify: false, expression: null },
        },
      ];
    }

    // wires into the object itself (relays and parameters keep their source on the container)
    for (const i of c.items) if (i.name === "Source") wires.push({ from: String(i.value), to: id });

    switch (kind) {
      case "slider": {
        const sl = childChunk(c, "Slider");
        const digits = num(sl, "Digits", 0);
        obj.slider = {
          min: num(sl, "Min", 0),
          max: num(sl, "Max", 100),
          value: num(sl, "Value", 0),
          digits,
          integer: digits === 0,
        };
        break;
      }
      case "panel":
        obj.text = text(c, "UserText");
        break;
      case "scribble":
        obj.text = text(c, "Text");
        break;
      case "toggle":
        obj.toggle = flag(c, "ToggleValue", false);
        break;
      case "valuelist":
        obj.choices = childChunks(c, "ListItem").map((li) => ({
          name: text(li, "Name"),
          expression: text(li, "Expression"),
          selected: flag(li, "Selected", false),
        }));
        break;
      case "colour":
        obj.colour = argbOf(itemOf(c, "SwatchColor")?.value) ?? undefined;
        break;
      case "script":
        obj.script = scriptOf(typeName, c);
        break;
      case "cluster": {
        const cluster = clusterOf(c);
        if (cluster) obj.cluster = cluster;
        else obj.raw = o;
        break;
      }
      case "group": {
        const members = c.items
          .filter((i) => i.name === "ID")
          .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
          .map((i) => String(i.value));
        groups.push({ id, name: text(c, "Name"), nickname: text(c, "NickName"), colour: argbOf(itemOf(c, "Colour")?.value), members });
        break;
      }
      case "other":
        obj.raw = o;
        break;
      default:
        break;
    }

    // a port's wires
    for (const p of [...inputs]) for (const s of p.sources) wires.push({ from: s, to: p.id });
    objects.push(obj);
  }

  const libChunk = childChunk(def, "GHALibraries");
  const libraries = (libChunk ? childChunks(libChunk, "Library") : []).map((l) => ({
    // older files name a library only by its assembly, "Name, Version=..., Culture=...": keep the first part
    name: text(l, "Name") || text(l, "AssemblyFullName").split(",")[0].trim(),
    id: text(l, "Id"),
    version: text(l, "Version") || text(l, "AssemblyVersion"),
    author: text(l, "Author"),
  }));

  return { name, pluginVersion, objects, wires, groups, libraries };
}
