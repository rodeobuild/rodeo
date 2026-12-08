// Node check of the version ledger. Run from web/: npx tsx src/convert/versions.check.ts
//
// The ledger (versions.ts) says which versions of a format Rodeo writes; each writer has its own
// list. This checks that the two agree, that the ledger is well formed, and that writeAs takes a
// version and refuses one it doesn't write.

import assert from "node:assert/strict";
import { VWX_EXPORT_YEARS } from "@rodeo.build/vwx/yearExport";
import { COLLADA_DEFAULT, COLLADA_VERSIONS } from "@rodeo.build/collada";
import { DXF_DEFAULT, DXF_VERSIONS } from "@rodeo.build/dxf/write";
import { FBX_DEFAULT, FBX_VERSIONS } from "@rodeo.build/fbx/write";
import { IFC_DEFAULT, IFC_VERSIONS } from "@rodeo.build/ifc/write";
import { PDF_DEFAULT, PDF_VERSIONS } from "@rodeo.build/pdf/write";
import { PLY_DEFAULT, PLY_VERSIONS } from "@rodeo.build/ply";
import { RHINO_DEFAULT, RHINO_VERSIONS } from "@rodeo.build/rhino/write";
import { SKP_DEFAULT, SKP_VERSIONS } from "@rodeo.build/skp";
import { STEP_DEFAULT, STEP_VERSIONS } from "@rodeo.build/step/write";
import { FORMATS } from "./formats.ts";
import { defaultWrite, LEDGER, versionsOf, writeVersion, writeVersions } from "./versions.ts";

// ---- the ledger is well formed ---------------------------------------------------------------------------

{
  const ids = LEDGER.map((f) => f.format);
  assert.equal(new Set(ids).size, ids.length, "each format is listed once");
  for (const f of LEDGER) {
    const versions = f.versions.map((v) => v.id);
    assert.equal(new Set(versions).size, versions.length, `${f.format}: each version id is listed once`);
    assert.ok(f.versions.length > 0, `${f.format}: has a version`);
    // oldest first, where the years are known
    const years = f.versions.map((v) => v.year).filter((y): y is number => y !== undefined);
    assert.deepEqual(years, [...years].sort((a, b) => a - b), `${f.format}: versions are oldest first`);
    if (f.writes !== undefined) {
      const written = f.versions.find((v) => v.id === f.writes);
      assert.ok(written && written.write !== "no", `${f.format}: the default (${f.writes}) is a version Rodeo writes`);
    } else {
      // Vectorworks has no default version: a drawing is saved as it is unless a year is asked for
      assert.ok(f.format === "vwx" || writeVersions(f.format).length === 0, `${f.format}: a format with written versions names its default`);
    }
  }
  console.log(`ok ${LEDGER.length} formats, ${LEDGER.reduce((n, f) => n + f.versions.length, 0)} versions, each listed once and oldest first`);
}

// ---- every format the converter knows is in the ledger, and the two agree on what is written ------------

{
  for (const f of FORMATS) {
    // "cad" is the converter's one id for five programs' parts, each of which has its own entry
    if (f.id === "cad") continue;
    const entry = versionsOf(f.id);
    assert.ok(entry, `${f.id} is in the ledger`);
    const written = writeVersions(f.id).length > 0;
    assert.equal(written, f.writeExtensions.length > 0, `${f.id}: the ledger and the format table agree on whether it is written`);
    const read = entry.versions.some((v) => v.read !== "no");
    assert.equal(read, f.readExtensions.length > 0, `${f.id}: the ledger and the format table agree on whether it is read`);
  }
  console.log(`ok all ${FORMATS.length - 1} converter formats are in the ledger, written and read as the format table says`);
}

// ---- the ledger offers exactly the versions each writer writes -------------------------------------------

{
  const writers: [string, readonly string[], string | undefined][] = [
    ["dxf", DXF_VERSIONS, DXF_DEFAULT],
    ["ifc", IFC_VERSIONS, IFC_DEFAULT],
    ["step", STEP_VERSIONS, STEP_DEFAULT],
    ["fbx", FBX_VERSIONS, FBX_DEFAULT],
    ["dae", COLLADA_VERSIONS, COLLADA_DEFAULT],
    ["pdf", PDF_VERSIONS, PDF_DEFAULT],
    ["3dm", RHINO_VERSIONS, RHINO_DEFAULT],
    ["ply", PLY_VERSIONS, PLY_DEFAULT],
    ["skp", SKP_VERSIONS, SKP_DEFAULT],
    ["vwx", VWX_EXPORT_YEARS.map(String), undefined],
  ];
  for (const [format, versions, def] of writers) {
    assert.deepEqual(writeVersions(format).map((v) => v.id).sort(), [...versions].sort(), `${format}: the ledger offers the versions its writer writes`);
    assert.equal(defaultWrite(format), def, `${format}: the ledger's default is the writer's`);
    for (const v of versions) assert.equal(writeVersion(format, v), v, `${format} ${v} is taken`);
  }
  console.log(`ok the ledger offers the versions of ${writers.length} writers, with their defaults`);
}

// ---- asking for a version --------------------------------------------------------------------------------

{
  assert.equal(writeVersion("dxf", undefined), undefined, "nothing asked: the writer's own default");
  assert.equal(writeVersion("dxf", "  "), undefined);
  assert.equal(writeVersion("dxf", "AC1015"), "2000", "a version is also named by what the file says");
  assert.equal(writeVersion("dxf", "ac1032"), "2018");
  assert.equal(writeVersion("dxf", "R12"), "r12", "in any case");
  assert.equal(writeVersion("ifc", "IFC2X3"), "2x3");
  assert.equal(writeVersion("ifc", "ifc4x3_add2"), "4x3");
  assert.equal(writeVersion("fbx", "7500"), "7.5");
  assert.equal(writeVersion("step", "AUTOMOTIVE_DESIGN"), "ap214");
  assert.throws(() => writeVersion("dxf", "r14"), /Rodeo doesn't write AutoCAD DXF version r14 \(it writes r12, 2000, 2004, 2007, 2010, 2013, 2018\)/);
  assert.throws(() => writeVersion("dwg", "2018"), /Rodeo doesn't write AutoCAD DWG/);
  assert.throws(() => writeVersion("ifc", "2x2"), /it writes 2x3, 4, 4x3/);
  // newest first, as a menu lists them
  assert.deepEqual(writeVersions("dxf").map((v) => v.id), ["2018", "2013", "2010", "2007", "2004", "2000", "r12"]);
  console.log("ok a version is asked for by id or by its marker, and one Rodeo doesn't write is refused with the ones it does");
}

console.log("all checks passed");
