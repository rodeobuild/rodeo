// What a DXF or DWG drawing holds beside its shapes, placed once the shapes are in (dxfImport.ts):
// its GROUP objects as Rodeo groups, its LIGHTs as light objects, each entity's extended data
// (XDATA) as a data record of its application, and each attribute's tag, block, prompt and default
// as a data record. The reading is in packages/dxf/src/read.ts.

import { type EditSession, MAX_FIELD_NAME, type RecordFieldSpec, type RecordValue } from "@rodeo.build/vwx";
import type { DxfDrawing, DxfLight, XDataPair } from "@rodeo.build/dxf/read";

/**
 * Groups the placed objects of each GROUP (by `idsOf`, the ids made from an entity's index) and names the
 * group after it unless it is an unnamed one (AutoCAD names those `*A1` and on). An object already in a group
 * stays in the first; a GROUP with fewer than two objects placed is not made. `ids` (the top-level objects)
 * loses the members and gains the groups. Returns how many groups were made.
 */
export function placeGroups(s: EditSession, drawing: DxfDrawing, idsOf: (entity: number) => readonly string[], ids: string[]): number {
  // the groups in order, each with the members no earlier group took, and its name (none for an unnamed one)
  const taken = new Set<string>();
  const top = new Set(ids);
  const sets: { members: string[]; name: string | undefined }[] = [];
  for (const g of drawing.groups ?? []) {
    const members = [...new Set(g.entities.flatMap(idsOf))].filter((id) => top.has(id) && !taken.has(id));
    if (members.length < 2) continue;
    for (const id of members) taken.add(id);
    sets.push({ members, name: g.name && !g.name.startsWith("*") ? g.name : undefined });
  }
  // every group in one change, then the names in one more: a change per group (and per name) costs a rebuild each, and the
  // names' table is written whole, so a drawing of thousands of groups took seconds. If the change is refused, the groups are
  // made one at a time, as they were.
  let groups: string[];
  try {
    groups = s.groupEach(sets.map((x) => x.members));
  } catch {
    return placeGroupsOneByOne(s, drawing, idsOf, ids);
  }
  const want = sets.flatMap((x, k) => (x.name ? [{ id: groups[k]!, name: x.name }] : []));
  if (want.length) s.setObjectNames(want);
  if (groups.length > 0) ids.splice(0, ids.length, ...ids.filter((id) => !taken.has(id)), ...groups);
  return groups.length;
}

/** placeGroups one group at a time: a group whose change is refused is left out, and its members stay free for the next. */
function placeGroupsOneByOne(s: EditSession, drawing: DxfDrawing, idsOf: (entity: number) => readonly string[], ids: string[]): number {
  const taken = new Set<string>();
  const top = new Set(ids);
  const made: string[] = [];
  for (const g of drawing.groups ?? []) {
    const members = [...new Set(g.entities.flatMap(idsOf))].filter((id) => top.has(id) && !taken.has(id));
    if (members.length < 2) continue;
    let group: string;
    try {
      group = s.groupObjects(members);
    } catch {
      continue;
    }
    for (const id of members) taken.add(id);
    made.push(group);
    if (g.name && !g.name.startsWith("*")) {
      try {
        s.setObjectName(group, g.name);
      } catch {
        // a name the drawing has already leaves the group unnamed
      }
    }
  }
  if (made.length > 0) ids.splice(0, ids.length, ...ids.filter((id) => !taken.has(id)), ...made);
  return made.length;
}

/**
 * Places each LIGHT as a light object in its class (`classOf` its layer), at its position in millimetres
 * (`scale` per file unit): a point light, a spot shining at its target, a distant light as a directional one
 * shining from its position to its target. Its name, whether it is on, its colour and its brightness (an
 * intensity of 10 or less as a factor, 1 being 100 %; a larger one is in photometric units and is left at
 * 100 %) are set. A SUN, and a light the drawing cannot hold, is counted in `skipped`. Returns the ids made.
 */
export function placeLights(s: EditSession, layerId: string, drawing: DxfDrawing, scale: number, classOf: (layer: string) => number, skipped: Record<string, number>): string[] {
  const out: string[] = [];
  const skip = (why: string): void => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };
  for (const l of drawing.lights ?? []) {
    if (l.kind === "sun" || !l.at) {
      skip(l.kind === "sun" ? "SUN (set it with Studies › Sun Position)" : "LIGHT with no position");
      continue;
    }
    const at = { x: l.at.x * scale, y: l.at.y * scale };
    const dir = directionOf(l);
    if (l.kind !== "point" && !dir) {
      skip("LIGHT with no direction");
      continue;
    }
    try {
      const kind = l.kind === "distant" ? "directional" : l.kind;
      const id = s.addObject(layerId, { kind: "light", at, z: l.at.z * scale, light: kind, ...(dir ? { direction: dir } : {}) }, classOf(l.layer ?? "0"));
      const hex = l.color !== undefined ? `#${l.color.toString(16).padStart(6, "0")}` : undefined;
      s.setLight(id, { on: l.on, ...(hex ? { color: hex } : {}), brightness: l.intensity > 0 && l.intensity <= 10 ? l.intensity : 1 });
      if (l.name) {
        try {
          s.setObjectName(id, l.name);
        } catch {
          // a name taken elsewhere in the drawing leaves the light unnamed
        }
      }
      out.push(id);
    } catch {
      skip("LIGHT");
    }
  }
  return out;
}

/** Where a spot or distant light shines (from its position to its target), or null for a point light or one with no length. */
function directionOf(l: DxfLight): [number, number, number] | null {
  if (!l.at || !l.target) return null;
  const d: [number, number, number] = [l.target.x - l.at.x, l.target.y - l.at.y, l.target.z - l.at.z];
  return Math.hypot(...d) > 0 ? d : null;
}

/**
 * Keeps each entity's extended data as a data record per application (a format named after the application,
 * "XDATA ACAD_MATERIAL_MAPPER" say), its groups as text fields named by group code, in their order
 * ("1000", "1000 2", "1040"...). `idsOf` gives the objects made from an entity's index. Returns how many
 * records were attached.
 */
export function keepXdata(s: EditSession, drawing: DxfDrawing, idsOf: (entity: number) => readonly string[]): number {
  const byApp = new Map<string, { id: string; pairs: readonly XDataPair[] }[]>();
  drawing.entities.forEach((e, i) => {
    if (!e.xdata) return;
    const ids = idsOf(i);
    if (ids.length === 0) return;
    for (const [app, pairs] of Object.entries(e.xdata)) {
      if (pairs.length === 0) continue;
      const list = byApp.get(app) ?? byApp.set(app, []).get(app)!;
      for (const id of ids) list.push({ id, pairs });
    }
  });
  const records: { id: string; format: number; fields: Record<string, RecordValue> }[] = [];
  for (const [app, list] of byApp) {
    const named = list.map((r) => ({ id: r.id, values: fieldValues(r.pairs) }));
    const fields: string[] = [];
    for (const r of named) for (const f of Object.keys(r.values)) if (!fields.includes(f)) fields.push(f);
    const specs: RecordFieldSpec[] = fields.map((name) => ({ name, kind: "text", value: "" }));
    let format: number;
    try {
      format = formatNamed(s, `XDATA ${app}`.slice(0, MAX_FIELD_NAME - 4), specs);
    } catch {
      continue;
    }
    for (const r of named) records.push({ id: r.id, format, fields: r.values });
  }
  if (records.length > 0) s.attachRecords(records);
  return records.length;
}

/**
 * Keeps each attribute's facts as a data record on the text drawn from it: an ATTRIB's tag and the block of the INSERT it
 * belongs to ("Attribute", fields Tag and Block, Block empty for one that stands alone), and an attribute definition's tag,
 * prompt and default value ("Attribute definition", fields Tag, Prompt and Default). `idsOf` gives the objects made from an
 * entity's index. An invisible attribute is not drawn and so has no record. Returns how many records were attached.
 */
export function keepAttributes(s: EditSession, drawing: DxfDrawing, idsOf: (entity: number) => readonly string[]): number {
  const byFormat = new Map<string, { id: string; fields: Record<string, RecordValue> }[]>();
  drawing.entities.forEach((e, i) => {
    const a = e.attribute;
    if (!a) return;
    const ids = idsOf(i);
    if (ids.length === 0) return;
    const name = a.kind === "ATTRIB" ? "Attribute" : "Attribute definition";
    const fields: Record<string, RecordValue> =
      a.kind === "ATTRIB" ? { Tag: a.tag, Block: a.block } : { Tag: a.tag, Prompt: a.prompt ?? "", Default: a.defaultValue ?? "" };
    const list = byFormat.get(name) ?? byFormat.set(name, []).get(name)!;
    for (const id of ids) list.push({ id, fields });
  });
  const records: { id: string; format: number; fields: Record<string, RecordValue> }[] = [];
  for (const [name, list] of byFormat) {
    const specs: RecordFieldSpec[] = Object.keys(list[0].fields).map((field) => ({ name: field, kind: "text", value: "" }));
    let format: number;
    try {
      format = formatNamed(s, name, specs);
    } catch {
      continue;
    }
    for (const r of list) records.push({ id: r.id, format, fields: r.fields });
  }
  if (records.length > 0) s.attachRecords(records);
  return records.length;
}

/** An application's groups as fields: each named by its group code, the second and later of a code numbered ("1000 2"). */
function fieldValues(pairs: readonly XDataPair[]): Record<string, string> {
  const seen = new Map<number, number>();
  const out: Record<string, string> = {};
  for (const p of pairs) {
    const n = (seen.get(p.code) ?? 0) + 1;
    seen.set(p.code, n);
    out[n === 1 ? String(p.code) : `${p.code} ${n}`] = p.value;
  }
  return out;
}

/** A new record format with these fields, named `name`, or "name 2" and on when the drawing has the name already. */
function formatNamed(s: EditSession, name: string, specs: readonly RecordFieldSpec[]): number {
  for (let n = 1; ; n++) {
    try {
      return s.createRecordFormat(n === 1 ? name : `${name} ${n}`, specs);
    } catch (err) {
      if (!/already/.test(String(err)) || n > 999) throw err;
    }
  }
}
