// Installs what the rigging objects need from the editor: the drawing's marker parts, colours, dashed line type,
// metal look and part adding (draw.ts), and the open drawing (rigging.ts). Imported by driver.ts at start.

import { colorMatcher } from "../../../app/pdfImport.ts";
import { markerParts } from "../../../app/tools/markers.ts";
import { addPart } from "../../../app/tools/detailing.ts";
import { metalAttrs } from "../../../app/tools/solidTool.ts";
import { store } from "../../../app/state.ts";
import { startStageWasm } from "../../../app/stageWasm.ts";
import { setRigHost } from "./draw.ts";
import { setRiggingSource } from "./rigging.ts";

setRigHost({
  markerParts,
  colour: (c) => colorMatcher()(c),
  dashed: () => store.session?.doc.lineTypes().find((t) => t.dashes.length > 0)?.style,
  metal: metalAttrs,
  addPart,
  warm: () => startStageWasm(),
  activeClass: () => store.activeClassIndex,
});
setRiggingSource(() => store.session);
