// The point-cloud object's place in Object Info (@rodeo.build/vwx's cloudObject.ts): how its points are coloured and
// how big they are drawn, which the 3D view and plan read from its parameters; its point count and source shown only.
// A cloud comes from an import (a LAS, LAZ, E57 or PLY scan), so Plug-in Insertion doesn't offer it.

import { CLOUD_COLOURS, CLOUD_PLUGIN } from "@rodeo.build/vwx/cloudObject";
import type { RecordValue } from "@rodeo.build/vwx";
import { attempt } from "./commands.ts";
import { registerPluginDrivers, type PluginDriver } from "./ext.ts";
import { toast } from "./toast.ts";

const SHOWN_ONLY = new Set(["Points", "Source"]);

function edit(id: string, values: Readonly<Record<string, RecordValue>>): void {
  attempt("Edit Point Cloud", (s) =>
    s.batch(() => {
      const rec = s.doc.records(id).find((r) => r.parametric && r.name === CLOUD_PLUGIN);
      if (!rec) throw new Error("That isn't a point cloud.");
      for (const [field, value] of Object.entries(values)) {
        if (SHOWN_ONLY.has(field)) continue;
        if (field === "Point Size" && !(typeof value === "number" && value > 0 && value <= 64)) throw new Error("A point's size is from 1 to 64 pixels.");
        if (field === "Colour" && !CLOUD_COLOURS.includes(value as (typeof CLOUD_COLOURS)[number])) throw new Error(`A cloud is coloured by ${CLOUD_COLOURS.join(", ")}.`);
        s.setRecordField(id, rec.format, field, value);
      }
    }),
  );
}

const driver: PluginDriver = {
  name: CLOUD_PLUGIN,
  shape: "point",
  builtIn: true,
  resets: false,
  note: "Points from a scan",
  label: (field) => (field === "Point Size" ? "Point Size (px)" : undefined),
  readOnly: (field) => SHOWN_ONLY.has(field),
  display: (field, value) => (field === "Points" && typeof value === "number" ? value.toLocaleString("en") : undefined),
  choices: (field) => (field === "Colour" ? CLOUD_COLOURS.map((value) => ({ value, label: value })) : undefined),
  place: () => toast("Import a scan (LAS, LAZ, E57, PLY) to make one.", "info"),
  edit,
  reset: async () => null,
  layout: () => null,
  widgetStates: () => {},
  press: () => {},
};
registerPluginDrivers(() => [driver]);
