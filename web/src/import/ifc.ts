// IFC import, the reading side: a building model's elements as mesh parts, read with web-ifc
// (MPL-2.0; its script and WebAssembly load only when a file is imported). Each element with
// geometry becomes a part, split by colour (and opacity) where its pieces differ, named as the element
// (or its IFC class when it has none), tagged with its IFC class, and grouped under the building storey
// that holds it, directly, through the element it is a part of, or through a space. web-ifc places the
// geometry in metres, y up, with the file's own length unit already applied (a millimetre file, an inch
// file). Spaces and openings are left out and counted; openings are voids already cut from what they
// open. Each element's property sets come with it as `extras.ifc`. An IFC-ZIP file is unzipped first;
// IFC-XML is refused, as web-ifc does not read it. It reads what export/ifc.ts writes.

import type { IfcAPI } from "web-ifc";
import type { PropertySets, Property } from "./building.ts";
import type { MeshFile, MeshPart } from "./mesh.ts";
import { unzip } from "./zip.ts";

type WebIfc = typeof import("web-ifc");

/** web-ifc's module and an IfcAPI it has initialised. */
export interface IfcReader {
  lib: WebIfc;
  api: IfcAPI;
}

/** A line's attributes as web-ifc gives them: a reference is { value: id, type }, a typed value { name, value }. */
type Line = Record<string, unknown>;

/** What an element carries besides its geometry, as a part's `extras.ifc`. */
export interface IfcExtras {
  /** the IFC class, e.g. "IfcWall" */
  type: string;
  globalId: string;
  name: string;
  /** its property sets, by name, in Rodeo's property kinds (lengths mm, areas mm², volumes mm³) */
  psets: PropertySets;
}

let loading: Promise<IfcReader> | null = null;

/** web-ifc, loaded and initialised once; a failed load is tried again next time. */
export function ifcReader(): Promise<IfcReader> {
  loading ??= (async () => {
    const lib = await import("web-ifc");
    const api = new lib.IfcAPI();
    const wasm = new URL("../../node_modules/web-ifc/web-ifc.wasm", import.meta.url).href;
    // one thread: the page isn't cross-origin isolated, and a model is read once
    await api.Init(() => wasm, true);
    return { lib, api };
  })().catch((err: unknown) => {
    loading = null;
    throw err;
  });
  return loading;
}

/**
 * Lets go of web-ifc, so the browser frees its memory once the work holding it is done: it grows
 * to hold the model being read and is never given back while it lives. The next ifcReader() starts
 * a new one. Call it when a file has been read, in a `finally`.
 */
export function releaseIfc(): void {
  loading = null;
}

/** A STEP reference's line id, or null. */
function ref(v: unknown): number | null {
  const id = (v as { value?: unknown } | null)?.value;
  return typeof id === "number" ? id : null;
}

function text(v: unknown): string {
  const s = (v as { value?: unknown } | null)?.value;
  return typeof s === "string" ? s.trim() : "";
}

/** True for a triangle without area (or with a corner that isn't a number), which a mesh can't hold. */
function flat(f: readonly number[]): boolean {
  if (!f.every(Number.isFinite)) return true;
  const u = [f[3] - f[0], f[4] - f[1], f[5] - f[2]];
  const v = [f[6] - f[0], f[7] - f[1], f[8] - f[2]];
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) === 0;
}

/** The factor of each SI prefix a length unit may carry. */
const PREFIX: Record<string, number> = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9 };

/** What a file's unit of one kind is in millimetres: `scale` multiplies a value in that unit into mm, mm² or mm³ (power 1, 2 or 3). */
export interface IfcUnit {
  scale: number;
  name: string;
}

/**
 * The file's unit of one kind (LENGTHUNIT, AREAUNIT or VOLUMEUNIT) from its unit assignment, as its
 * scale into mm to the power given: a metre with its prefix (a millimetre file: 1, "MILLI METRE"), or a
 * conversion-based unit (an inch: 25.4, "inch"). Null when the assignment has no unit of that kind.
 */
export function ifcUnit(reader: IfcReader, model: number, kind: "LENGTHUNIT" | "AREAUNIT" | "VOLUMEUNIT", power: 1 | 2 | 3): IfcUnit | null {
  const { lib, api } = reader;
  const line = (id: number): Line => api.GetLine(model, id) as Line;
  // a unit line's scale into mm to the power: an SI unit is its metre prefix, to the power; a conversion-based unit is its factor times its base unit
  const scaleOf = (id: number, depth: number): number | null => {
    if (depth > 4) return null;
    const type = api.GetNameFromTypeCode(api.GetLineType(model, id));
    const l = line(id);
    if (/^IfcSIUnit$/i.test(type)) return (1000 * (PREFIX[text(l.Prefix).toUpperCase()] ?? 1)) ** power;
    if (/^IfcConversionBasedUnit$/i.test(type)) {
      // the factor is a measure with the base unit: its value in that unit, to the power
      const measureId = ref(l.ConversionFactor);
      if (measureId === null) return null;
      const measure = line(measureId);
      const base = ref(measure.UnitComponent);
      const value = (measure.ValueComponent as { value?: unknown } | null)?.value;
      if (base === null || typeof value !== "number") return null;
      const inner = scaleOf(base, depth + 1);
      return inner === null ? null : value ** power * inner;
    }
    return null;
  };
  const assignments = api.GetLineIDsWithType(model, lib.IFCUNITASSIGNMENT);
  for (let i = 0; i < assignments.size(); i++) {
    const units = (line(assignments.get(i)).Units ?? []) as unknown[];
    for (const u of units) {
      const id = ref(u);
      if (id === null) continue;
      const l = line(id);
      if (text(l.UnitType).toUpperCase() !== kind) continue;
      const scale = scaleOf(id, 0);
      if (scale === null) continue;
      const prefix = text(l.Prefix);
      const name = text(l.Name);
      return { scale, name: prefix ? `${prefix} ${name}` : name };
    }
  }
  return null;
}

/** Each kind of measure's scale into Rodeo's property units (mm, mm², mm³). */
interface Scales {
  length: number;
  area: number;
  volume: number;
}

/** A typed value's plain value: web-ifc gives a number as `_representationValue` (its `value` only for a string or a boolean). */
function plain(v: unknown): unknown {
  const t = v as { value?: unknown; _representationValue?: unknown } | null;
  if (!t || typeof t !== "object") return undefined;
  return t.value !== undefined ? t.value : t._representationValue;
}

/** An IFC typed value (a property's NominalValue, an enumeration item) as Rodeo's property value and kind, in the file's units converted to mm, m² or m³. */
function typedValue(v: unknown, scales: Scales): { kind: Property["kind"]; value: string | number | boolean } | null {
  const t = v as { name?: unknown; _internalValue?: unknown } | null;
  if (!t || typeof t !== "object") return null;
  const type = typeof t.name === "string" ? t.name.toUpperCase() : "";
  const raw = plain(v);
  if (type === "IFCTIMESTAMP" && typeof t._internalValue === "number") return { kind: "text", value: new Date(t._internalValue * 1000).toISOString() };
  if (typeof raw === "boolean") return { kind: "boolean", value: raw };
  if (typeof raw === "string") return raw.trim() ? { kind: "text", value: raw } : null;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (/LENGTHMEASURE$/.test(type)) return { kind: "length", value: raw * scales.length };
  if (/AREAMEASURE$/.test(type)) return { kind: "area", value: raw * scales.area };
  if (/VOLUMEMEASURE$/.test(type)) return { kind: "volume", value: raw * scales.volume };
  if (/^IFC(INTEGER|COUNTMEASURE)$/.test(type)) return { kind: "integer", value: Math.round(raw) };
  return { kind: "number", value: raw };
}

/** A quantity's value (QuantityLength's LengthValue and the like) as Rodeo's kind, from the file's length unit. */
function quantityValue(q: Line, scales: Scales): { kind: Property["kind"]; value: number } | null {
  const key = Object.keys(q).find((k) => /Value$/.test(k) && k !== "Name");
  const raw = key ? plain(q[key]) : undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  if (key === "LengthValue") return { kind: "length", value: raw * scales.length };
  if (key === "AreaValue") return { kind: "area", value: raw * scales.area };
  if (key === "VolumeValue") return { kind: "volume", value: raw * scales.volume };
  if (key === "CountValue") return { kind: "integer", value: Math.round(raw) };
  return { kind: "number", value: raw };
}

/**
 * The IFC file's elements as parts, in metres and y up as web-ifc places them (the file's length
 * unit already applied, so `frame` is 1000 mm to the unit).
 */
export function parseIfc(bytes: Uint8Array, reader: IfcReader): MeshFile {
  const { lib, api } = reader;
  // an IFC-ZIP holds one .ifc (STEP) file: unzip it and read that
  if (/^PK/.test(String.fromCharCode(...bytes.subarray(0, 2)))) {
    const members = [...unzip(bytes).keys()].filter((name) => /\.ifc$/i.test(name));
    if (members.length !== 1) throw new Error("the zip holds no single .ifc file");
    return parseIfc(unzip(bytes).get(members[0])!(), reader);
  }
  // IFC-XML (.ifcxml) is the same schema in XML; web-ifc doesn't read it, so it is refused here
  if (/^(﻿)?\s*(<\?xml|<ifcXML)/i.test(new TextDecoder().decode(bytes.subarray(0, 256)))) {
    throw new Error("it is IFC-XML (.ifcxml), which Rodeo doesn't read; save it as IFC-SPF (.ifc) first");
  }
  // a STEP file, as IFC is, opens with its standard's number (after a byte order mark, maybe)
  if (!/^(﻿)?\s*ISO-10303-21;/.test(new TextDecoder().decode(bytes.subarray(0, 64)))) {
    throw new Error("it isn't an IFC file");
  }
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  try {
    if (!/^IFC/i.test(api.GetModelSchema(model) ?? "") || api.GetLineIDsWithType(model, lib.IFCPROJECT).size() === 0) {
      throw new Error("it isn't an IFC file");
    }
    const line = (id: number): Line => api.GetLine(model, id) as Line;
    const ids = (type: number): number[] => {
      const v = api.GetLineIDsWithType(model, type);
      const out: number[] = [];
      for (let i = 0; i < v.size(); i++) out.push(v.get(i));
      return out;
    };
    // what each kind of measure is in: the file's unit of it, else SI metres, square and cubic
    const units = {
      length: ifcUnit(reader, model, "LENGTHUNIT", 1) ?? { scale: 1000, name: "METRE" },
      area: ifcUnit(reader, model, "AREAUNIT", 2) ?? { scale: 1e6, name: "SQUARE_METRE" },
      volume: ifcUnit(reader, model, "VOLUMEUNIT", 3) ?? { scale: 1e9, name: "CUBIC_METRE" },
    };
    const scales: Scales = { length: units.length.scale, area: units.area.scale, volume: units.volume.scale };

    // what holds what: an element's spatial container, and a part's whole
    const container = new Map<number, number>();
    for (const id of ids(lib.IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
      const rel = line(id);
      const at = ref(rel.RelatingStructure);
      if (at === null) continue;
      for (const e of (rel.RelatedElements ?? []) as unknown[]) {
        const k = ref(e);
        if (k !== null) container.set(k, at);
      }
    }
    const whole = new Map<number, number>();
    for (const id of ids(lib.IFCRELAGGREGATES)) {
      const rel = line(id);
      const at = ref(rel.RelatingObject);
      if (at === null) continue;
      for (const e of (rel.RelatedObjects ?? []) as unknown[]) {
        const k = ref(e);
        if (k !== null) whole.set(k, at);
      }
    }
    const storeys = new Map<number, string>();
    for (const id of ids(lib.IFCBUILDINGSTOREY)) storeys.set(id, text(line(id).Name) || `Storey ${storeys.size + 1}`);
    const storeyOf = (id: number): string | undefined => {
      const seen = new Set<number>();
      for (let at: number | undefined = id; at !== undefined && !seen.has(at); at = container.get(at) ?? whole.get(at)) {
        seen.add(at);
        const name = storeys.get(at);
        if (name !== undefined) return name;
      }
      return undefined;
    };

    // each element's property sets, read once: a definition (IfcPropertySet, IfcElementQuantity) relates to
    // the elements it is defined for, by IfcRelDefinesByProperties
    const sets = new Map<number, { name: string; props: Record<string, Property> }>();
    const setOf = (defId: number): { name: string; props: Record<string, Property> } | null => {
      const cached = sets.get(defId);
      if (cached) return cached;
      const type = api.GetNameFromTypeCode(api.GetLineType(model, defId)).toLowerCase();
      const d = line(defId);
      const name = text(d.Name);
      const props: Record<string, Property> = {};
      if (type === "ifcpropertyset") {
        for (const p of (d.HasProperties ?? []) as unknown[]) {
          const pid = ref(p);
          if (pid === null) continue;
          const single = line(pid);
          const pname = text(single.Name);
          const nominal = typedValue(single.NominalValue, scales);
          if (pname && nominal) props[pname] = { name: pname, ...nominal };
        }
      } else if (type === "ifcelementquantity") {
        for (const q of (d.Quantities ?? []) as unknown[]) {
          const qid = ref(q);
          if (qid === null) continue;
          const quantity = line(qid);
          const qname = text(quantity.Name);
          const v = quantityValue(quantity, scales);
          if (qname && v) props[qname] = { name: qname, ...v };
        }
      } else return null;
      const out = { name: name || type, props };
      sets.set(defId, out);
      return out;
    };
    const setsOf = new Map<number, PropertySets>();
    for (const id of ids(lib.IFCRELDEFINESBYPROPERTIES)) {
      const rel = line(id);
      const def = ref(rel.RelatingPropertyDefinition);
      if (def === null) continue;
      const set = setOf(def);
      if (!set || !Object.keys(set.props).length) continue;
      for (const o of (rel.RelatedObjects ?? []) as unknown[]) {
        const k = ref(o);
        if (k === null) continue;
        const cur = setsOf.get(k) ?? {};
        cur[set.name] = [...(cur[set.name] ?? []), ...Object.values(set.props)];
        setsOf.set(k, cur);
      }
    }

    const parts: MeshPart[] = [];
    api.StreamAllMeshes(model, (mesh) => {
      const type = api.GetNameFromTypeCode(api.GetLineType(model, mesh.expressID));
      // an opening is a void cut from what it opens, so its own mesh is left out
      if (/^IfcOpening/.test(type)) return;
      const element = line(mesh.expressID);
      const name = text(element.Name) || type;
      const group = storeyOf(mesh.expressID);
      const psets = setsOf.get(mesh.expressID) ?? {};
      const extras: IfcExtras = { type, globalId: text(element.GlobalId), name: text(element.Name), psets };
      const byColour = new Map<string, MeshPart>();
      const placed = mesh.geometries;
      for (let i = 0; i < placed.size(); i++) {
        const pg = placed.get(i);
        const geo = api.GetGeometry(model, pg.geometryExpressID);
        try {
          const v = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize());
          const index = api.GetIndexArray(geo.GetIndexData(), geo.GetIndexDataSize());
          if (index.length < 3) continue;
          const c = pg.color;
          const key = [c.x, c.y, c.z, c.w].map((n) => Math.round(n * 255)).join(",");
          let part = byColour.get(key);
          if (!part) {
            part = {
              name,
              faces: [],
              color: { r: c.x, g: c.y, b: c.z },
              tag: type,
              extras: { ifc: extras },
              ...(c.w < 1 ? { opacity: c.w } : {}),
              ...(group !== undefined ? { group } : {}),
            };
            byColour.set(key, part);
            parts.push(part);
          }
          // column-major 4×4, vertices x, y, z then the normal
          const m = pg.flatTransformation;
          const at = (k: number, out: number[]): void => {
            const x = v[6 * k];
            const y = v[6 * k + 1];
            const z = v[6 * k + 2];
            out.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
          };
          for (let t = 0; t + 2 < index.length; t += 3) {
            const f: number[] = [];
            at(index[t], f);
            at(index[t + 1], f);
            at(index[t + 2], f);
            if (!flat(f)) part.faces.push(f);
          }
        } finally {
          geo.delete();
        }
      }
    });
    // storey by storey as the file lists them (web-ifc streams by kind), then the rest; a part
    // whose triangles were all slivers goes
    const rank = new Map([...storeys.values()].map((name, i) => [name, i]));
    const kept = parts.filter((p) => p.faces.length).sort((a, b) => (rank.get(a.group ?? "") ?? rank.size) - (rank.get(b.group ?? "") ?? rank.size));
    const skipped: Record<string, number> = {};
    const spaces = ids(lib.IFCSPACE).length;
    if (spaces) skipped.space = spaces;
    const openings = ids(lib.IFCOPENINGELEMENT).length;
    if (openings) skipped.opening = openings;
    // web-ifc's geometry is metres and y up; its own length unit (the file's) is already applied
    return { parts: kept, skipped, frame: { mm: 1000, yUp: true } };
  } finally {
    api.CloseModel(model);
  }
}
