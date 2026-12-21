// Checks the version an export is written in (exportVersion.ts): which formats get a Version field and
// which are not asked, the Vectorworks years offered for a drawing's own year, the version kept per format
// and per file handle. No DOM: localStorage is stubbed, and the dialogs are not opened.
// Run from web/: npx tsx src/app/exportVersion.check.ts

import assert from "node:assert/strict";
import { askVwxYear, fileVersion, keepFileVersion, keepVersion, lastVersion, versionField, vwxYearsFor } from "./exportVersion.ts";

// localStorage: a plain map (the module reads it through a try, so a missing one is also fine)
const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
};

let checks = 0;
function check(label: string, fn: () => void): void {
  fn();
  checks++;
  void label;
}

const optionIds = (f: ReturnType<typeof versionField>): string[] => (f && f.kind === "choice" ? f.options.map((o) => o.value) : []);

check("a format with many versions: a choice of them, newest first", () => {
  const f = versionField("dxf");
  assert.ok(f && f.kind === "choice");
  const ids = optionIds(f);
  assert.ok(ids.length > 2, "several AutoCAD versions");
  assert.equal(ids[0], "2018", "newest first");
  assert.ok(ids.includes("r12"));
  assert.equal(f.value, "r12", "the default when nothing was kept");
});

check("SketchUp: 2025 and 2017, newest first, 2017 the default", () => {
  const skp = versionField("skp");
  assert.ok(skp && skp.kind === "choice");
  assert.deepEqual(optionIds(skp), ["2025", "2017"]);
  assert.equal(skp.value, "2017");
  assert.equal(skp.options[1].label, "SketchUp 2017");
});

check("a format with one version: a choice with that one option, not null", () => {
  const svg = versionField("svg");
  assert.deepEqual(optionIds(svg), ["1.1"]);
  const kml = versionField("kml");
  assert.deepEqual(optionIds(kml), ["2.2"]);
  assert.equal(kml?.kind === "choice" ? kml.options[0].label : "", "KML 2.2");
});

check("a format with no version to ask: no field (obj, emf, shp, usdz) and Rodeo's own", () => {
  for (const f of ["obj", "emf", "shp", "usdz", "rodeo"]) assert.equal(versionField(f), null, f);
});

check("the field's key defaults to version, and can be named", () => {
  const f = versionField("glb", "gltfVersion");
  assert.ok(f && f.kind === "choice");
  assert.equal(f.key, "gltfVersion");
  assert.deepEqual(optionIds(f), ["2.0"]);
});

check("the version last picked is kept per format, and offered next time", () => {
  keepVersion("dxf", "2013");
  assert.equal(lastVersion("dxf"), "2013");
  const f = versionField("dxf");
  assert.equal(f?.kind === "choice" ? f.value : null, "2013");
});

check("a kept version that the format no longer writes falls back to its default", () => {
  keepVersion("dxf", "r9");
  assert.equal(lastVersion("dxf"), "r12", "r9 is read, not written");
  keepVersion("dxf", "nonsense");
  assert.equal(lastVersion("dxf"), "r12");
});

check("a one-version format's version is its one option whatever was kept", () => {
  keepVersion("svg", "1.0");
  assert.equal(lastVersion("svg"), "1.1");
});

check("the Vectorworks years offered for a drawing's own year, newest first", () => {
  assert.deepEqual(vwxYearsFor(2026), [2026, 2025, 2024, 2023, 2022, 2021, 2019, 2018, 2017, 2016, 2013, 2010, 2008]);
  assert.deepEqual(vwxYearsFor(2027), [2027, 2026, 2025, 2024, 2023, 2022, 2021, 2019, 2018, 2017, 2016, 2013, 2010, 2008]);
  assert.deepEqual(vwxYearsFor(2024), [2024, 2023, 2022, 2021, 2019, 2018, 2017, 2016, 2013, 2010, 2008]);
  assert.deepEqual(vwxYearsFor(2020), [2020, 2019, 2018, 2017, 2016, 2013, 2010, 2008], "2020 isn't written, but its own year is offered as it is");
  assert.deepEqual(vwxYearsFor(2013), [2013, 2010, 2008]);
});

// askVwxYear with no known year opens no dialog, so it can be awaited here
assert.equal(await askVwxYear(null), null, "no year known: no dialog, the drawing is written as it is");
checks++;

check("a file handle keeps the version it was last written in, per handle", () => {
  const a = {} as FileSystemFileHandle;
  const b = {} as FileSystemFileHandle;
  assert.equal(fileVersion(a), undefined, "not written here yet");
  keepFileVersion(a, "2024");
  assert.equal(fileVersion(a), "2024");
  assert.equal(fileVersion(b), undefined, "another file is not affected");
  keepFileVersion(a, "2025");
  assert.equal(fileVersion(a), "2025", "the latest write wins");
});

console.log(`exportVersion.check: ${checks} checks passed`);
