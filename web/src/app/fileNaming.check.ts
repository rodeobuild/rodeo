// npx tsx src/app/fileNaming.check.ts
import { isUntitledAs, isVectorworksName, keptAs, namedAs } from "./fileNaming.ts";

let failed = 0;
const ok = (cond: boolean, what: string): void => {
  if (!cond) {
    failed++;
    console.log("FAIL", what);
  }
};

// a stand-in for a file handle: only its identity matters here
const handle = { kind: "file", name: "x" } as unknown as FileSystemFileHandle;

// formats Rodeo writes keep the handle
for (const name of ["house.3dm", "plan.dxf", "model.ifc", "box.obj", "x.vwx", "x.sta", "HOUSE.3DM", "part.step", "x.pdf", "x.3mf"]) {
  ok(keptAs({ name, handle, source: null }).handle === handle, `keeps the handle of ${name}`);
}
// formats Rodeo reads but doesn't write drop it
for (const name of ["house.dwg", "Project.rvt", "Project.rfa", "Building.pln", "photo.jpg", "scan.psd", "sheet.xlsx", "data.csv", "x.blend"]) {
  const kept = keptAs({ name, handle, source: null });
  ok(kept.handle === null && kept.name === name, `drops the handle of ${name} (${kept.handle === null ? "null" : "kept"})`);
}
// a cloud source follows the same rule
const source = { kind: "gdrive", label: "Google Drive", id: "abc" };
ok(keptAs({ name: "house.3dm", handle: null, source }).source === source, "keeps a cloud source for a written format");
ok(keptAs({ name: "house.dwg", handle: null, source }).source === null, "drops a cloud source for a format not written");

// untitled: Save asks where it goes unless something is kept behind the drawing
ok(isUntitledAs(namedAs("house.dwg")), "a DWG drawing is untitled");
ok(!isUntitledAs({ name: "house.3dm", handle, source: null }), "a Rhino drawing with its handle is not untitled");
ok(!isUntitledAs({ name: "house.3dm", handle: null, source }), "a Rhino drawing with its cloud source is not untitled");
ok(isUntitledAs({ name: "house.3dm", handle: null, source: null }), "a Rhino drawing with nothing behind it is untitled");

// Vectorworks names
ok(isVectorworksName("a.VWX") && isVectorworksName("a.sta"), "a .vwx or .sta is a Vectorworks name");
ok(!isVectorworksName("a.3dm") && !isVectorworksName("a.vwx.dxf"), "other names are not");

console.log(failed === 0 ? "fileNaming: all checks pass" : `fileNaming: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
