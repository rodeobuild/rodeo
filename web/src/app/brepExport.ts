// File > Export > Export STEP (3D only)… and Export IGES (3D only)…, as Vectorworks' Export Options has
// them: Export Solid as Trimmed Surfaces, then the 3D objects on the design layers the 3D view shows as
// a .stp file (packages/step/src/write.ts) or an .igs file (packages/step/src/igesWrite.ts).

import { exportIges } from "@rodeo.build/step/igesWrite";
import { partsBlob } from "@rodeo.build/codecs";
import { exportStep, type StepVersion } from "@rodeo.build/step/write";
import { modelOf } from "@rodeo.build/vwx/scene3d";
import { nextPaint } from "./dom.ts";
import { appContext } from "./ext.ts";
import { download } from "./fileio.ts";
import { withWasm } from "./formatWasm.ts";
import { warmFormat } from "./formatWarm.ts";
import { withoutHidden } from "./hiddenObjects.ts";
import { showLoading } from "./loading.ts";
import { baseOf, type FileOut } from "./saveFormats.ts";
import { store } from "./state.ts";
import { keepVersion, versionField } from "./exportVersion.ts";
import { errorMessage, toast } from "./toast.ts";
import { toolPrefs } from "./toolPrefs.ts";

const FORMATS = {
  step: { name: "STEP", ext: "stp", type: "model/step", write: exportStep },
  iges: { name: "IGES", ext: "igs", type: "model/iges", write: exportIges },
} as const;

/**
 * File > Export STEP (3D only)… and Export IGES (3D only)…: asks the options, then hands the file to `out`
 * (a download unless given). Resolves true once it is written; false when cancelled, when there is nothing to
 * write, or on failure.
 */
export async function exportBrepDialog(format: keyof typeof FORMATS, out: FileOut = download): Promise<boolean> {
  const f = FORMATS[format];
  const session = store.session;
  const ctx = appContext();
  if (!session || !ctx) return false;
  let layers = ctx.scene.drawnLayers(store.activeLayerId).filter((l) => l.kind === "design");
  if (!layers.length) layers = ctx.scene.layers().filter((l) => l.kind === "design" && l.visibility !== "hidden");
  const shown = new Set(layers.map((l) => l.id));
  const doc = withoutHidden(session.doc);
  if (!doc.model3d().some((m) => shown.has(m.layerId) && m.triangles.length > 0)) {
    toast("No 3D objects on the visible design layers.", "info");
    return false;
  }
  // STEP is written for one of three application protocols; IGES, where it has several, for its versions (one shown, disabled, when it has one)
  const version = versionField(format);
  // step.wasm writes both; it is fetched and warmed while the options are asked (formatWarm.ts)
  void warmFormat("step");
  const v = await toolPrefs(
    "Export Options",
    [{ kind: "check", key: "trimmed", label: "Export Solid as Trimmed Surfaces", value: false }, ...(version ? [version] : [])],
    "Each object's flat faces as a solid where they close round it, else as surfaces, in millimetres; with Trimmed Surfaces every face is a body of its own. Curved surfaces go flat-faceted, as the 3D view draws them.",
  );
  if (!v || store.session !== session) return false;
  const done = showLoading(`Writing the ${f.name} file…`);
  try {
    // the module, started when the options were asked: the writers' gates send it the model (TypeScript if it didn't start)
    await Promise.all([nextPaint(), withWasm(import("@rodeo.build/step"), "step")]);
    const name = baseOf(store.fileName) || "drawing";
    const picked = version ? v.choice("version") : undefined;
    if (picked) keepVersion(format, picked);
    const r = format === "step" ? exportStep(modelOf(doc, shown), v.flag("trimmed"), baseOf(store.fileName), undefined, picked as StepVersion | undefined) : f.write(modelOf(doc, shown), v.flag("trimmed"), baseOf(store.fileName));
    await out(`${name}.${f.ext}`, partsBlob(r.parts, f.type));
    const bodies = [r.solids ? `${r.solids} ${r.solids === 1 ? "solid" : "solids"}` : "", r.surfaces ? `${r.surfaces} ${r.surfaces === 1 ? "surface body" : "surface bodies"}` : ""].filter(Boolean).join(" and ");
    toast(`${f.name} file written: ${bodies}, ${r.faces} faces${picked === "ap203" ? ", without colours or layers, which AP203 doesn't have" : ""}.`, "info");
    return true;
  } catch (err) {
    toast(`${f.name} export failed: ${errorMessage(err)}`);
    return false;
  } finally {
    done();
  }
}
