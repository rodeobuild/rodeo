// Checks the HEADER variables the DXF writer sets for the file's current layer and styles: $CLAYER (the drawing's active
// design layer, or layer 0 when that layer is frozen or the file is by class), $TEXTSTYLE, $DIMSTYLE (after R12, where
// the DIMSTYLE table is) and $LTSCALE (1: Rodeo writes every dash in world millimetres). Written as R12, AutoCAD 2000 and
// 2018, the TypeScript writer and the module (exportDxf takes the module's copy when it is loaded) give the same file, and
// dxfHeaderVariables reads the values back. Run from web/:
//   npx tsx packages/dxf/src/dxfHeaderVars.check.ts </dev/null

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf, exportDxfPartsTs, type DxfVersion } from "./write.ts";
import { dxfHeaderVariables } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const VERSIONS: DxfVersion[] = ["r12", "2000", "2018"];

/** The header's text of a drawing whose active design layer is (or is not) frozen. */
function drawing(frozenActive: boolean) {
  const s = openVwx(blankDrawing("mm"), "headerVars.vwx");
  const active = s.doc.layers().find((l) => l.kind === "design" && l.active)!;
  if (frozenActive) s.setLayerVisibility(active.id, "hidden");
  return { s, active };
}

for (const version of VERSIONS) {
  const { s, active } = drawing(false);
  const text = exportDxf(s.doc, { version });
  const ts = exportDxfPartsTs(s.doc, { version }).join("");
  check(text === ts, `${version}: the module and the TypeScript write the same file`);
  const vars = dxfHeaderVariables(text);
  // R12 names take underscores for spaces; a later version keeps the name
  const dxfName = version === "r12" ? active.name.replace(/ /g, "_") : active.name;
  check(vars.get("CLAYER") === dxfName, `${version}: CLAYER is the active design layer (${dxfName})`);
  check(vars.get("LTSCALE") === 1, `${version}: $LTSCALE reads back as 1`);
  check(vars.get("TEXTSTYLE") === (version === "r12" ? "STANDARD" : "Standard"), `${version}: $TEXTSTYLE is the Standard style`);
  check((vars.get("DIMSTYLE") ?? null) === (version === "r12" ? null : "Standard"), `${version}: $DIMSTYLE only where the DIMSTYLE table is`);

  const frozen = drawing(true);
  const frozenText = exportDxf(frozen.s.doc, { version });
  check(dxfHeaderVariables(frozenText).get("CLAYER") === "0", `${version}: a frozen active layer leaves layer 0 current`);
  check(frozenText === exportDxfPartsTs(frozen.s.doc, { version }).join(""), `${version}: frozen case, module and TypeScript agree`);
}

console.log(failures ? `${failures} failure(s)` : "all header variable checks pass");
process.exit(failures ? 1 : 0);
