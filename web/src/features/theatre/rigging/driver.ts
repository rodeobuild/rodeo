// The rigging objects' Object Info: each Rodeo rigging object shows its record's fields (fields.ts) as rows
// and, when one is edited, writes the fields and draws the object again from them (draw.ts), as one undo
// step. Vectorworks' Lighting Pipe is read (rigging.ts) but not edited here. A weight typed as a bare number
// takes the drawing's unit (kg or lb, per metre or per foot along a member).

import { attempt } from "../../../app/commands.ts";
import { store } from "../../../app/state.ts";
import { registerPluginDrivers, type PluginDriver, type PluginWidget } from "../../../app/ext.ts";
import type { RecordValue } from "@rodeo.build/vwx";
import { imperialUnits, parseWeight } from "@rodeo.build/stage/rigShapes";
import { F, fieldsOf, isDefaultPipeWeight, kindOf, nameOf, parsePerLength, perLengthText, pipeKgPerM, RIG, weightText, type RigKind } from "./fields.ts";
import { redrawRig } from "./draw.ts";
import "./host.ts";

const CHOICES: Readonly<Partial<Record<string, readonly { readonly value: string; readonly label: string }[]>>> = {
  [F.profile]: [
    { value: "box", label: "Box" },
    { value: "triangle", label: "Triangle" },
    { value: "ladder", label: "Ladder" },
  ],
  [F.lineType]: [
    { value: "single", label: "Single" },
    { value: "double", label: "Double" },
  ],
  [F.ends]: [
    { value: "none", label: "None" },
    { value: "start", label: "Start" },
    { value: "end", label: "End" },
    { value: "both", label: "Both" },
  ],
  [F.ticks]: [
    { value: "none", label: "None" },
    { value: "line", label: "Line" },
    { value: "dot", label: "Dot" },
  ],
  [F.origin]: [
    { value: "centre", label: "Center of Pipe" },
    { value: "split", label: "Split from Center" },
  ],
  [F.position]: [
    { value: "up", label: "Hoist Up" },
    { value: "down", label: "Hoist Down" },
    { value: "none", label: "Not Shown" },
  ],
  [F.turn]: [
    { value: "level", label: "Non-Rotated" },
    { value: "across", label: "Perpendicular" },
    { value: "angled", label: "Angled" },
  ],
  [F.weightMode]: [
    { value: "distributed", label: "Distributed Weight" },
    { value: "total", label: "Total Weight" },
  ],
};

/** what the Name is for each kind, as the object has a Name of its own above: a light's Position names a truss or pipe */
const NAME_LABEL: Readonly<Record<RigKind, string>> = { truss: "Position Name", curved: "Position Name", pipe: "Position Name", hoist: "Name", point: "Point Name", load: "Load Name" };

/** the fields listed first */
const FIRST: readonly string[] = [F.name, F.hoistId, F.loadId, F.category, F.loadWeight, F.height, F.weightPerM, F.maxPoint, F.maxSpread, F.capacity, F.hoistWeight];

/** Fields the layout doesn't list: the path and closed flag (drawn from it), a measurement's stored offsets */
const HIDDEN = new Set<string>([F.path, F.closed, F.measureX, F.measureY, F.loadKind]);

const WEIGHTS = new Set<string>([F.maxPoint, F.capacity, F.hoistWeight]);
const PER_LENGTH = new Set<string>([F.weightPerM, F.maxSpread]);

/** a weight field's text as it is kept: with its unit, blank for none; throws when it isn't a weight */
function weightKept(field: string, typed: string, imperial: boolean): string {
  if (!typed.trim()) return "";
  const per = PER_LENGTH.has(field);
  const pounds = /lb|#/i.test(typed) || (imperial && !/kg/i.test(typed));
  const kg = per ? parsePerLength(typed, imperial) : parseWeight(typed, imperial);
  if (kg === null) throw new Error(per ? "Type a weight per length, like 8 kg/m or 5 lb/ft." : "Type a weight, like 20 kg or 45 lb.");
  return per ? perLengthText(kg, pounds) : weightText(kg, pounds);
}

/** a driver's layout: what a rigger sets first (FIRST), then how it is drawn, in the order fields.ts lists it */
function layoutOf(kind: RigKind): readonly PluginWidget[] {
  const names = fieldsOf(kind).map((f) => f.name).filter((name) => !HIDDEN.has(name) && !(kind === "hoist" && name === F.name));
  const first = FIRST.filter((name) => names.includes(name));
  return [...first, ...names.filter((name) => !first.includes(name))].map((field, i): PluginWidget => ({ id: i + 1, kind: "param", field, label: "", level: 0 }));
}

/** one driver per kind */
function driverOf(kind: RigKind): PluginDriver {
  return {
    name: nameOf(kind),
    shape: "point",
    builtIn: true,
    label: (field) => (field === F.name ? NAME_LABEL[kind] : undefined),
    readOnly: (field) => field === F.loadKind,
    choices: (field) => CHOICES[field],
    place: () => {},
    edit(id, values) {
      attempt("Edit Rigging", (s) =>
        s.batch(() => {
          const rec = s.doc.records(id).find((r) => r.parametric && r.name === nameOf(kind));
          if (!rec) throw new Error("That isn't a rigging object.");
          // a pipe's weight follows its Diameter while the weight is still the default for the old diameter
          const next = { ...values } as Record<string, RecordValue>;
          const imperial = imperialUnits(s.doc.info.units);
          for (const [field, value] of Object.entries(next)) if (WEIGHTS.has(field) || PER_LENGTH.has(field)) next[field] = weightKept(field, String(value ?? ""), imperial);
          if (kind === "pipe" && F.diameter in next) {
            const oldD = Number(rec.fields.find((f) => f.name === F.diameter)?.value);
            const oldW = String(rec.fields.find((f) => f.name === F.weightPerM)?.value ?? "");
            const newD = Number(next[F.diameter]);
            if (oldD > 0 && newD > 0 && !(F.weightPerM in next) && isDefaultPipeWeight(oldW, oldD)) next[F.weightPerM] = perLengthText(pipeKgPerM(newD), imperial);
          }
          for (const [field, value] of Object.entries(next)) s.setRecordField(id, rec.format, field, value);
          const err = redrawRig(s, id, kind);
          if (err) throw new Error(err);
        }),
      );
    },
    async reset(id) {
      const s = store.session;
      if (!s) return "No drawing is open.";
      try {
        s.batch(() => {
          const err = redrawRig(s, id, kind);
          if (err) throw new Error(err);
        });
        return null;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    layout: () => layoutOf(kind),
    widgetStates: () => {},
    press: () => {},
  };
}

registerPluginDrivers(() => (Object.values(RIG) as string[]).map((name) => driverOf(kindOf(name) as RigKind)));
