// Components that keep their ports in a ParameterData chunk (Merge, Expression, and the newer components) and
// parameters that keep their source on the container, read into the same shape as the rest: toDefinition looks
// for param_input chunks only and leaves these as "other" objects with no ports. Run by readGrasshopper on every
// definition. Run anywhere: no DOM, no Node-only imports.

import { childChunk, childChunks, itemOf, type GhChunk } from "./archive.ts";
import type { GhDefinition, GhObject, GhPort, GhValue } from "./definition.ts";

const LABEL_TYPES: Record<string, string> = {
  Coordinate: "point", Interval: "interval", string: "text", null_string: "text", ON_Data: "geometry",
  RefID: "guid", diffuse: "colour", ambient: "colour", emission: "colour", specular: "colour", color: "colour",
  Plane: "plane", Line: "line", Size: "size", Integer: "integer",
};

function pathText(text: string): number[] {
  const body = text.replace(/[{}\s]/g, "");
  return body === "" ? [] : body.split(";").map((p) => Number(p));
}

function strOf(c: GhChunk, name: string): string {
  const it = itemOf(c, name);
  return typeof it?.value === "string" ? it.value : "";
}

/** A port read from a ParameterData chunk (also used by definition.ts for objects that keep ports there). */
export function portFrom(p: GhChunk): GhPort {
  const access = Number(itemOf(p, "Access")?.value ?? 0);
  const mapping = Number(itemOf(p, "Mapping")?.value ?? 0);
  const values: GhValue[] = [];
  const pd = childChunk(p, "PersistentData");
  if (pd) {
    for (const b of childChunks(pd, "Branch")) {
      const path = pathText(strOf(b, "Path"));
      for (const it of childChunks(b, "Item")) {
        const first = it.items[0];
        if (!first) continue;
        const type = first.name === "number" && first.code === 3 ? "integer" : Object.hasOwn(LABEL_TYPES, first.name) ? LABEL_TYPES[first.name] : first.name;
        values.push({ path, type, value: first.value });
      }
    }
  }
  const sources = p.items.filter((i) => i.name === "Source").sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((i) => String(i.value));
  return {
    id: strOf(p, "InstanceGuid"),
    name: strOf(p, "Name"),
    nickname: strOf(p, "NickName"),
    access: access === 2 ? "tree" : access === 1 ? "list" : "item",
    sources,
    values,
    modifiers: { flatten: mapping === 1, graft: mapping === 2, reverse: false, simplify: mapping === 3, expression: null },
  };
}

/** Gives the "other" objects that have them their ports (and the wires into them), or makes them relays. */
export function supplement(def: GhDefinition): void {
  for (const obj of def.objects as GhObject[]) {
    const o = obj.raw;
    if (!o || obj.kind !== "other") continue;
    const c = childChunk(o, "Container");
    if (!c) continue;
    const expr = strOf(c, "Expression");
    if (expr) (obj as GhObject & { expression?: string }).expression = expr;
    const pdata = childChunk(c, "ParameterData");
    if (pdata) {
      const byIndex = (a: GhChunk, b: GhChunk) => (a.index ?? 0) - (b.index ?? 0);
      obj.inputs = childChunks(pdata, "InputParam").sort(byIndex).map(portFrom);
      obj.outputs = childChunks(pdata, "OutputParam").sort(byIndex).map(portFrom);
      obj.kind = "component";
      for (const p of obj.inputs) for (const s of p.sources) def.wires.push({ from: s, to: p.id });
      delete obj.raw;
    } else if (c.items.some((i) => i.name === "Source")) {
      obj.kind = "relay";
      obj.inputs = [];
      obj.outputs = [];
      delete obj.raw;
    }
  }
}
