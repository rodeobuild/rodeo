// The studies as an agent uses them (features/agents/tools.ts's "study" tool): listing the kinds
// with their settings, placing one, changing one. An agent names a kind by what the menu calls it
// and gives settings by name; each is taken as its field takes it, and one that isn't a setting of
// the kind is an error that names those that are, so a wrong guess corrects itself.

import type { EditSession, RecordValue } from "@rodeo.build/vwx";
import { editStudy, placeStudy, studiesIn, studyKinds, studyOf } from "./engine.ts";
import { allFields, type FieldDef, type StudyKind } from "@rodeo.build/site/kind";

export interface StudyCall {
  readonly kind?: unknown;
  readonly settings?: unknown;
  readonly at?: unknown;
  readonly id?: unknown;
  readonly describe?: unknown;
}

/** A setting as the list tells of it: "number, starts 51.5, -89.9 to 89.9" or "one of seasons | months | day". */
function about(f: FieldDef): string {
  const start = f.type === "layers" ? "" : `, starts ${JSON.stringify(f.value)}`;
  if (f.type === "choice") return `${f.label}: one of ${(f.choices ?? []).map((c) => c.value).join(" | ")}${start}`;
  if (f.type === "date") return `${f.label}: a date "2026-06-21"${start}`;
  if (f.type === "time") return `${f.label}: a time "13:30"${start}`;
  if (f.type === "layers") return `${f.label}: layers top first as "Name | material | metres thick; ..." (materials: topsoil, subsoil, loam, clay, silt, sand, gravel, cobbles, till, alluvium, peat, chalk, limestone, sandstone, mudstone, shale, granite, basalt, bedrock, fill, concrete, permafrost, water)`;
  const range = f.min !== undefined && f.max !== undefined ? `, ${f.min} to ${f.max}` : "";
  return `${f.label}: ${f.type === "bool" ? "true or false" : f.type}${start}${range}`;
}

function findKind(name: string): StudyKind {
  const want = name.trim().toLowerCase();
  const kind = studyKinds().find((k) => k.label.toLowerCase() === want || k.name.toLowerCase() === want || k.name.toLowerCase() === `rodeo ${want}`);
  if (!kind) throw new Error(`no kind of study is called "${name}": there are ${studyKinds().map((k) => k.label).join(", ")}`);
  return kind;
}

/** Settings as given by name, each as its field keeps it. */
function settingsOf(kind: StudyKind, given: unknown): Record<string, RecordValue> {
  if (given === undefined || given === null) return {};
  if (typeof given !== "object" || Array.isArray(given)) throw new Error("settings is an object of setting names and values");
  const fields = allFields(kind);
  const out: Record<string, RecordValue> = {};
  for (const [name, value] of Object.entries(given as Record<string, unknown>)) {
    const f = fields.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!f) throw new Error(`${kind.label} has no setting "${name}": it has ${fields.map((x) => x.name).join(", ")}`);
    if (f.type === "number" || f.type === "integer") {
      const n = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(n)) throw new Error(`${f.name} takes a number`);
      out[f.name] = f.type === "integer" ? Math.round(n) : n;
    } else if (f.type === "bool") out[f.name] = value === true || value === "true";
    else if (f.type === "choice") {
      const v = String(value);
      const c = (f.choices ?? []).find((x) => x.value.toLowerCase() === v.toLowerCase() || x.label.toLowerCase() === v.toLowerCase());
      if (!c) throw new Error(`${f.name} is one of ${(f.choices ?? []).map((x) => x.value).join(", ")}`);
      out[f.name] = c.value;
    } else out[f.name] = String(value);
  }
  return out;
}

/**
 * What the "study" tool does in a drawing: with no kind and no id, the kinds there are and the
 * studies in the drawing; with a kind and `describe`, that kind's settings; with a kind, one placed
 * on `layerId` at `at` (world mm); with an id, that study's settings changed (or read, with none
 * given). `north` is the drawing's north.
 */
export function studyTool(s: EditSession, layerId: string | null, north: number, a: StudyCall): unknown {
  if (typeof a.id === "string" && a.id) {
    const found = studyOf(s, a.id);
    if (!found) throw new Error(`${a.id} is not a study: call study with no arguments to list those in the drawing`);
    const values = settingsOf(found.kind, a.settings);
    if (!Object.keys(values).length) return { id: a.id, kind: found.kind.label, settings: found.values };
    s.batch(() => editStudy(s, a.id as string, values, north));
    return { id: a.id, kind: found.kind.label, changed: values };
  }
  if (typeof a.kind === "string" && a.kind) {
    const kind = findKind(a.kind);
    if (a.describe === true) return { kind: kind.label, shows: kind.blurb, settings: Object.fromEntries(allFields(kind).map((f) => [f.name, about(f)])) };
    if (!layerId) throw new Error("no layer is active to put it on");
    const at = Array.isArray(a.at) && a.at.length === 2 && a.at.every((v) => typeof v === "number" && Number.isFinite(v)) ? { x: a.at[0] as number, y: a.at[1] as number } : { x: 0, y: 0 };
    const values = settingsOf(kind, a.settings);
    const id = s.batch(() => placeStudy(s, layerId, at, kind, values, north));
    const scale = s.doc.layers().find((l) => l.id === layerId)?.scale || 1;
    return { id, kind: kind.label, at: [at.x, at.y], note: `Sizes are mm on paper: on this 1:${scale} layer a Size of ${kind.size} is ${Math.round(kind.size * scale)} mm in the drawing.` };
  }
  return {
    kinds: studyKinds().map((k) => ({ kind: k.label, family: k.family, shows: k.blurb })),
    everyKindHas: Object.fromEntries(allFields(studyKinds()[0]).filter((f) => f.group === "Look").map((f) => [f.name, about(f)])),
    inDrawing: studiesIn(s).map((x) => ({ id: x.id, kind: x.kind.label })),
  };
}
