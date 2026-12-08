// Checks the GDTF writer (@rodeo.build/gdtf): every catalogue type written as a GDTF and read back by its reader. Run with:
//   npx tsx src/export/gdtf.check.ts
// GDTF_XSD=<gdtf.xsd> and VALIDATE=<python with lxml> also validate each description against the schema, as
// docs/formats/gdtf.md describes (the schema is DIN SPEC 15800's, from the GDTF share; not kept in this repo).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURE_TYPES } from "../features/theatre/fixture.ts";
import { parseGdtf, type GdtfBeam, type GdtfGeometry } from "@rodeo.build/gdtf";
import { gdtfDate, gdtfFile, gdtfFileName, gdtfXml, plainName, type GdtfType } from "@rodeo.build/gdtf";

const date = "2026-12-06T12:00:00";
assert.equal(gdtfDate(new Date(Date.UTC(2026, 11, 6, 12, 0, 0, 450))), date, "UTC to the second");

// names in the characters GDTF's Name allows
assert.equal(plainName("Profile 19°"), "Profile 19deg");
assert.equal(plainName("Zoom Profile 25–50°"), "Zoom Profile 25-50deg");
assert.equal(plainName("Fresnel & Co"), "Fresnel Co");
assert.equal(plainName("°°"), "degdeg");
assert.equal(plainName("★"), "Instrument", "nothing left: a name still");
assert.equal(gdtfFileName("PAR 64 NSP"), "Rodeo@PAR 64 NSP.gdtf");

const firstBeam = (list: readonly GdtfGeometry[]): GdtfBeam | undefined => {
  for (const g of list) {
    const found = g.beam ?? firstBeam(g.children);
    if (found) return found;
  }
  return undefined;
};

const xsd = process.env.GDTF_XSD;
const python = process.env.VALIDATE;
const dir = xsd && python ? mkdtempSync(join(tmpdir(), "gdtf-check-")) : "";

for (const ft of FIXTURE_TYPES) {
  const t: GdtfType = { name: ft.label, key: ft.key, glyph: ft.glyph, footprint: ft.footprint, watts: ft.watts, weightKg: ft.weightKg, beamDeg: ft.beamDeg, fieldDeg: ft.fieldDeg, lumens: ft.lumens };
  const g = parseGdtf(gdtfFile(t, date));
  assert.equal(g.dataVersion, "1.2", ft.key);
  assert.equal(g.manufacturer, "Rodeo", ft.key);
  assert.equal(g.shortName, ft.key, `${ft.key}: the ShortName is the catalogue key`);
  assert.equal(g.longName, ft.label, `${ft.key}: the LongName is the label as written`);
  assert.equal(g.name, plainName(ft.label), ft.key);
  assert.equal(g.modes.length, 1, ft.key);
  assert.equal(g.modes[0].name, "Default", ft.key);
  assert.equal(g.modes[0].footprint, Math.max(1, ft.footprint), `${ft.key}: the mode is as wide as the footprint`);
  assert.deepEqual(g.modes[0].breaks, [1], ft.key);
  assert.equal(g.modes[0].channels[0].attribute, "Dimmer", `${ft.key}: the dimmer comes first`);
  assert.equal(g.powerW, ft.watts, `${ft.key}: the beam's power`);
  assert.equal(g.weightKg, ft.weightKg, ft.key);
  const beam = firstBeam(g.geometries);
  assert.ok(beam, `${ft.key}: a beam`);
  assert.equal(beam!.beamAngle, ft.beamDeg, ft.key);
  assert.equal(beam!.fieldAngle, Math.max(ft.fieldDeg, ft.beamDeg), `${ft.key}: the field is never narrower than the beam`);
  assert.equal(beam!.luminousFlux, ft.lumens, ft.key);
  assert.ok(g.mesh.parts.length > 0, `${ft.key}: a body to draw`);
  assert.deepEqual(g.warnings, [], `${ft.key}: nothing the reader is unsure of`);
  if (dir) {
    const file = join(dir, `${ft.key}.xml`);
    writeFileSync(file, gdtfXml(t, date));
    execFileSync(python!, ["-I", "-c", "import sys;from lxml import etree;s=etree.XMLSchema(etree.parse(sys.argv[1]));d=etree.parse(sys.argv[2]);s.assertValid(d)", xsd!, file]);
  }
}
if (dir) {
  rmSync(dir, { recursive: true });
  console.log(`${FIXTURE_TYPES.length} descriptions valid against ${xsd}`);
}

// a mover is a base, a yoke axis and a head axis holding the beam
const mover = parseGdtf(gdtfFile({ name: "Spot Mover", key: "spotmover", glyph: "moving", footprint: 16, watts: 470, weightKg: 22, beamDeg: 15, fieldDeg: 22, lumens: 9000 }, date));
assert.equal(mover.geometries[0].name, "Base");
assert.equal(mover.geometries[0].children[0].kind, "Axis");
assert.equal(mover.geometries[0].children[0].children[0].name, "Head");
assert.ok(firstBeam([mover.geometries[0].children[0].children[0]]), "the beam is under the head");

// the same type writes the same bytes (but for the date), and another type a different FixtureTypeID
const t1: GdtfType = { name: "Profile 26°", key: "profile26", glyph: "ellipsoidal", footprint: 1, watts: 750, weightKg: 7.7, beamDeg: 18, fieldDeg: 26, lumens: 10500 };
assert.equal(gdtfXml(t1, date), gdtfXml({ ...t1 }, date));
assert.notEqual(parseGdtf(gdtfFile(t1, date)).fixtureTypeId, parseGdtf(gdtfFile({ ...t1, watts: 575 }, date)).fixtureTypeId);
// a footprint of 0 still writes one channel
assert.equal(parseGdtf(gdtfFile({ ...t1, footprint: 0 }, date)).modes[0].footprint, 1);
// names and text that need escaping stay well-formed
assert.equal(parseGdtf(gdtfFile({ ...t1, name: 'A <"quoted"> & name' }, date)).longName, 'A <"quoted"> & name');

console.log("gdtf.check.ts (export): all checks passed");
