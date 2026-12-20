// A plant placed with Rodeo's Plant tool: a plug-in object ("Rodeo Plant") that keeps Landmark's plant parameter
// names (plant ID, latin name, common name, spread, height), so Tools > Reports > Plant Schedule counts it as it
// counts a Landmark plant, and Object Info edits it. Its drawing is what the tool always drew in plan (plantPlan),
// and it is drawn again when its spread, height or style change (rodeoPlantKind.ts).

import type { EditSession, NewShape, PluginFieldSpec, Pt } from "@rodeo.build/vwx";
import { plantPlan, type Drawing, type PlantStyle } from "@rodeo.build/stage/detailShapes";
import { store } from "../../app/state.ts";
import { canopyFaces } from "@rodeo.build/site/landmarkShapes";
import { RODEO_PLANT } from "@rodeo.build/site/landmarkRead";
import { startSiteWasm } from "../../app/siteWasm.ts";

const TEXT = 4;
const DIMENSION = 7;

const shapesOf = (d: Drawing): NewShape[] => [
  ...d.outlines.map((points): NewShape => ({ kind: "polygon", points, closed: true })),
  ...d.lines.map((points): NewShape => ({ kind: "polyline", points, closed: false })),
  ...d.circles.map((c): NewShape => ({ kind: "arc", center: c.center, radius: c.radius, startAngle: 0, sweepAngle: 360 })),
];

/** the colour of a plant's canopy in 3D, found in the drawing's palette */
export const PLANT_CANOPY = "#7f9f6a";

/** What a plant schedule lists beside its spread: its names, its size as a note ("" shows its spread) and its height (0: not set). */
export interface PlantInfo {
  latin?: string;
  common?: string;
  size?: string;
  height?: number;
}

/** the plant's parameters, with `spread`, `style` and `info` as the tool has them; the names stay empty until someone gives them */
function fields(spread: number, style: PlantStyle, info: PlantInfo): PluginFieldSpec[] {
  return [
    { name: "plant ID", type: TEXT, value: "" },
    { name: "latin name", type: TEXT, value: info.latin ?? "" },
    { name: "common name", type: TEXT, value: info.common ?? "" },
    { name: "spread", type: DIMENSION, value: spread },
    { name: "height", type: DIMENSION, value: info.height ?? 0 },
    { name: "size", type: TEXT, value: info.size ?? "" },
    { name: "plant style", type: TEXT, value: style },
  ];
}

/** Draws the plant again from its parameters, at its origin: its plan, and its round canopy in 3D, in the palette colour `canopy`, when it has a height. */
export function drawRodeoPlant(s: EditSession, id: string, layerId: string, spread: number, height: number, style: PlantStyle, canopy?: number): void {
  startSiteWasm();
  if (!(spread > 0)) throw new Error("A plant needs a spread.");
  const plan = plantPlan({ x: 0, y: 0 }, spread, style);
  const classIndex = s.doc.object(id)?.classIndex ?? undefined;
  const ids = s.addObjects(layerId, shapesOf(plan!), classIndex, { ...store.drawAttrs });
  if (height > 0 && canopy !== undefined) {
    const c = canopy;
    const base = s.doc.heightsOf(id)?.min ?? 0;
    ids.push(...s.addMeshes(layerId, [canopyFaces({ x: 0, y: 0 }, spread / 2, spread / 2, 0, base, base + height)], classIndex, { ...store.drawAttrs, fillPattern: 1, fillFore: c, fillBack: c, fillOpacity: 100, lineStyle: 0 }));
  }
  s.setPluginDrawing(id, ids);
}

/** One plant at `at` on a layer, as part of a batch (its 3D canopy, in palette colour `canopy`, when `info` gives a height), in the active class unless `classIndex` says another (null: the drawing's default); its id. */
export function addRodeoPlant(s: EditSession, layerId: string, at: Pt, spread: number, style: PlantStyle, classIndex: number | null = store.activeClassIndex, info: PlantInfo = {}, canopy?: number): string {
  // the format keeps blank names and no size: a plant saved before a field existed takes the format's value for it, so the
  // names and size of this one are given to it alone
  const given = fields(spread, style, info);
  const id = s.addPluginObject(layerId, RODEO_PLANT, fields(spread, style, {}), Object.fromEntries(given.map((f) => [f.name, f.value])), at, 0, classIndex ?? undefined);
  const height = info.height ?? 0;
  drawRodeoPlant(s, id, layerId, spread, height, style, canopy);
  return id;
}
