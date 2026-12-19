// Object Info for a Rodeo Plant (rodeoPlant.ts): its parameters a group at a time, and its drawing made again when its
// spread, height or style change.

import { nearColour } from "../../app/siteModel.ts";
import type { EditSession } from "@rodeo.build/vwx";
import type { LandmarkKind } from "./kinds.ts";
import { RODEO_PLANT, type Params } from "@rodeo.build/site/landmarkRead";
import { PLANT_CANOPY, drawRodeoPlant } from "./rodeoPlant.ts";

function redraw(s: EditSession, p: Params): void {
  drawRodeoPlant(s, p.id, p.layerId, p.num("spread"), p.num("height"), p.text("plant style") === "circle" ? "circle" : "scalloped", nearColour(s.doc)(PLANT_CANOPY));
}

export const rodeoPlant: LandmarkKind = {
  name: RODEO_PLANT,
  note: "A plant from Rodeo's Plant tool: a change to its spread, height or style draws it again; a plant schedule counts it by its ID and names",
  groups: [
    { title: "Plant", fields: ["plant ID", "latin name", "common name"] },
    { title: "Size", fields: ["spread", "height", "size"] },
    { title: "Display", fields: ["plant style"] },
  ],
  labels: { "plant ID": "Plant ID", "latin name": "Latin Name", "common name": "Common Name", spread: "Spread", height: "Height", size: "Size", "plant style": "Plant Style" },
  choices: { "plant style": ["scalloped", "circle"] },
  draws: ["spread", "height", "plant style"],
  redraw,
};
