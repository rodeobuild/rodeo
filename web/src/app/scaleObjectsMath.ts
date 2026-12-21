// The arithmetic and the transform behind Modify > Scale Objects, kept apart from its dialog
// (scaleObjects.ts). The maths lives in @rodeo.build/geom (scaleObjects, run in geom.wasm where it is loaded); this file keeps
// the names the dialog and its check import. The dialog imports the editor's screens and styles, which Node cannot load, so
// the check (scaleObjects.check.ts) runs these against a real edit session without them.

export { distanceFactor, isFactor, scaleAbout, scaleObjectsIn, type ScaleBy, type ScalePlan } from "@rodeo.build/geom/scaleObjects";
