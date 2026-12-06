// Checks for mvr.ts, with the expected text worked out by hand in the comments. Run with:
//   npx tsx src/features/theatre/patch/mvr.check.ts

import assert from "node:assert/strict";
import type { Fixture } from "../fixture.ts";
import { DEFAULT_STAGE } from "../stage.ts";
import { zipFiles } from "../../../export/zip.ts";
import { unzip } from "../../../import/zip.ts";
import { colourOf, gdtfOf, gdtfsOf, instrumentTypeOf, modeOf, mvrWarnings, mvrXml, parseMvr, unescapeXml, uuidOf, type MvrFixture } from "./mvr.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const base: Fixture = {
  id: "",
  layerId: "L",
  classIndex: 0,
  native: true,
  at: { x: 0, y: 0 },
  type: "profile26",
  label: "Profile 26°",
  glyph: "ellipsoidal",
  position: "",
  unit: "",
  channel: "",
  universe: 0,
  address: 0,
  footprint: 1,
  dimmer: "",
  circuit: "",
  color: "",
  gobo: "",
  purpose: "",
  accessory: "",
  notes: "",
  watts: 750,
  weightKg: 7.7,
  beamDeg: 18,
  fieldDeg: 26,
  lumens: 10500,
  heightMm: 6000,
  focus: null,
  aimDeg: -90,
};
const fx = (id: string, o: Partial<Fixture> = {}): Fixture => ({ ...base, id, ...o });
const frame = DEFAULT_STAGE;

// instrument types by GDTF name
assert.equal(instrumentTypeOf("Robe Spot 250.gdtf"), "spotmover");
assert.equal(instrumentTypeOf("PAR 64 VNSP.gdtf"), "parnsp");
assert.equal(instrumentTypeOf("Followspot 1200.gdtf"), "followspot");
assert.equal(instrumentTypeOf("LED Wash Mover.gdtf"), "washmover");
assert.equal(instrumentTypeOf("Fresnel 650 W.gdtf"), "fresnel1k");
assert.equal(instrumentTypeOf("Generic.gdtf"), "profile26", "no keyword: the default profile");

// uuids: 8-4-4-4-12 upper case, version 4, the same every time
const uuid = uuidOf("fixture-1");
assert.match(uuid, /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/);
assert.equal(uuidOf("fixture-1"), uuid);
assert.notEqual(uuidOf("fixture-2"), uuid);

// colour: no gel is white in CIE xyY (D65), Y 100 per cent
assert.equal(colourOf(""), "{0.3127,0.329,100}");

// entities
assert.equal(unescapeXml("Box &amp; Boom &lt;1&gt; &quot;q&quot; &#65;&#x42;"), 'Box & Boom <1> "q" AB');

// A: universe 2 address 10 (absolute 522), hung at (1200.5, -300) with its lens at 2500 mm, on "Box & Boom"
// B: unpatched, at (-2000, 8000), lens at 6000 mm (the default), on "1st Electric"
// C: universe 1 address 1, at (3000.25, 1000), lens at 4000.5 mm, unit 12, on "1st Electric"
const A = fx("A", { label: "Fresnel & Co", position: "Box & Boom", unit: "3", universe: 2, address: 10, at: { x: 1200.5, y: -300 }, heightMm: 2500 });
const B = fx("B", { label: "Profile 26°", position: "1st Electric", at: { x: -2000, y: 8000 } });
const C = fx("C", { label: "PAR 64 NSP", position: "1st Electric", unit: "12", universe: 1, address: 1, at: { x: 3000.25, y: 1000 }, heightMm: 4000.5 });
const xml = mvrXml([A, B, C], frame, "Show & Tour");
assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="no"?>'));
assert.ok(
  xml.includes(
    '<GeneralSceneDescription verMajor="1" verMinor="5" provider="Rodeo" providerVersion="1"><UserData><Data provider="Rodeo" ver="1"><Drawing name="Show &amp; Tour"/></Data></UserData><Scene><AUXData/><Layers>',
  ),
);
assert.ok(xml.includes('<Layer name="Box &amp; Boom" uuid="'), "the layer's name is escaped");
assert.ok(xml.includes('<Fixture name="Fresnel &amp; Co" uuid="'), "the instrument's name is escaped");
assert.ok(xml.includes("<Matrix>{1,0,0}{0,1,0}{0,0,1}{1200.5,-300,2500}</Matrix>"), "the matrix's origin is x, y and the lens height");
assert.ok(xml.includes("<GDTFSpec>Fresnel &amp; Co.gdtf</GDTFSpec>"));
assert.ok(xml.includes("<FixtureID>3</FixtureID><UnitNumber>3</UnitNumber>"));
assert.ok(xml.includes('<Addresses><Address break="0">522</Address></Addresses>'), "universe 2 address 10 is 522");
assert.equal(xml.split("<Addresses>").length - 1, 2, "B is unpatched, so it has no Addresses");
assert.equal(xml.split("<Fixture ").length - 1, 3);
assert.ok(xml.includes('<UserData/>') === false, "a named drawing has its name in the user data");
assert.ok(mvrXml([B], frame, "  ").includes("<UserData/>"), "an empty name leaves the user data empty");

// round trip: positions, heights, units, addresses and layers come back as they went
const back = parseMvr(xml);
assert.equal(back.length, 3);
const byName = new Map(back.map((f) => [f.name, f]));
const IDENTITY_ROTATION = [1, 0, 0, 0, 1, 0, 0, 0, 1];
assert.deepEqual(byName.get("Fresnel & Co"), { name: "Fresnel & Co", x: 1200.5, y: -300, z: 2500, unit: "3", spec: "Fresnel & Co.gdtf", address: 522, layer: "Box & Boom", rotation: IDENTITY_ROTATION, mode: "Default", breaks: [] });
assert.deepEqual(byName.get("Profile 26°"), { name: "Profile 26°", x: -2000, y: 8000, z: 6000, unit: "", spec: "Profile 26°.gdtf", address: 0, layer: "1st Electric", rotation: IDENTITY_ROTATION, mode: "Default", breaks: [] });
assert.deepEqual(byName.get("PAR 64 NSP"), { name: "PAR 64 NSP", x: 3000.25, y: 1000, z: 4000.5, unit: "12", spec: "PAR 64 NSP.gdtf", address: 1, layer: "1st Electric", rotation: IDENTITY_ROTATION, mode: "Default", breaks: [] });

// a file another program wrote: a declaration, a comment, a unit number but no FixtureID, and a fixture nested in another's child list
const other = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  "<!-- from another program -->",
  '<GeneralSceneDescription verMajor="1" verMinor="5"><Scene><Layers>',
  '<Layer name="Truss 1" uuid="X"><ChildList>',
  '<Fixture name="Robe Spot 250" uuid="Y"><Matrix>{1,0,0}{0,1,0}{0,0,1}{10,20,30}</Matrix>' +
    '<GDTFSpec>Robe Spot 250.gdtf</GDTFSpec><FixtureID></FixtureID><UnitNumber>7</UnitNumber>' +
    '<Addresses><Address break="0">513</Address></Addresses>',
  '<ChildList><Fixture name="Clamp" uuid="Z"><Matrix>{1,0,0}{0,1,0}{0,0,1}{-5,-6,-7}</Matrix><GDTFSpec>Par.gdtf</GDTFSpec></Fixture></ChildList>',
  "</Fixture>",
  "</ChildList></Layer>",
  "</Layers></Scene></GeneralSceneDescription>",
].join("\n");
assert.deepEqual(parseMvr(other), [
  { name: "Robe Spot 250", x: 10, y: 20, z: 30, unit: "7", spec: "Robe Spot 250.gdtf", address: 513, layer: "Truss 1", rotation: IDENTITY_ROTATION, mode: "", breaks: [] },
  { name: "Clamp", x: -5, y: -6, z: -7, unit: "", spec: "Par.gdtf", address: 0, layer: "Truss 1", rotation: IDENTITY_ROTATION, mode: "", breaks: [] },
]);
assert.deepEqual(parseMvr("<GeneralSceneDescription/>"), []);

// rotation, mode and the Addresses of breaks 1 and up, as a file from another program gives them
const turned = [
  '<GeneralSceneDescription verMajor="1" verMinor="6"><Scene><Layers><Layer name="Bar" uuid="B"><ChildList>',
  '<Fixture name="Spot" uuid="S"><Matrix>{0,-1,0}{1,0,0}{0,0,1}{10,20,30}</Matrix><GDTFSpec>Robe Spot 250.gdtf</GDTFSpec>',
  '<GDTFMode>Standard</GDTFMode><Addresses><Address break="0">513</Address><Address break="1">514</Address></Addresses></Fixture>',
  "</ChildList></Layer></Layers></Scene></GeneralSceneDescription>",
].join("");
const [spot] = parseMvr(turned);
assert.deepEqual(spot.rotation, [0, -1, 0, 1, 0, 0, 0, 0, 1], "the first three groups of Matrix are the rotation, as the file writes them");
assert.equal(spot.mode, "Standard");
assert.deepEqual(spot.breaks, [{ break: 1, address: 514 }], "an Address with break 1 is read with its break and address");
assert.equal(spot.address, 513, "the break-0 Address is still the instrument's address");
// a Matrix with no rotation (two groups) reads as the identity
assert.deepEqual(parseMvr('<GeneralSceneDescription><Layer name="L"><Fixture name="Q"><Matrix>{5,6,7}</Matrix></Fixture></Layer></GeneralSceneDescription>')[0].rotation, IDENTITY_ROTATION);

// a GDTF in the archive: its mode's footprint and breaks, the Address breaks checked against them
const enc = new TextEncoder();
const gdtfText = (name: string, modes: string): string =>
  `<?xml version="1.0"?><GDTF DataVersion="1.2"><FixtureType Name="${name}" Manufacturer="Robe"><Models/><Geometries/>` +
  `<DMXModes>${modes}</DMXModes></FixtureType></GDTF>`;
const spotGdtf = gdtfText(
  "Robe Spot 250",
  '<DMXMode Name="Standard" Geometry="Body"><DMXChannels>' +
    '<DMXChannel DMXBreak="1" Geometry="Body" Offset="1"/><DMXChannel DMXBreak="2" Geometry="Body" Offset="1,2"/>' +
    "</DMXChannels></DMXMode>" +
    '<DMXMode Name="Basic" Geometry="Body"><DMXChannels><DMXChannel DMXBreak="1" Geometry="Body" Offset="1"/></DMXChannels></DMXMode>',
);
const archive = zipFiles([
  ["GeneralSceneDescription.xml", enc.encode(turned)],
  ["gdtf/Robe Spot 250.gdtf", zipFiles([["description.xml", enc.encode(spotGdtf)]])],
  ["bad/Broken.gdtf", enc.encode("not a zip")],
]);
const found = gdtfsOf(unzip(archive));
assert.equal(found.gdtfs.size, 1, "the GDTF is read from its folder in the archive");
assert.ok(found.warnings.some((w) => w.includes("Broken.gdtf")), "a GDTF that won't read is said, not kept");
const spotFile = gdtfOf("Robe Spot 250.gdtf", found.gdtfs);
assert.ok(spotFile, "the GDTF an instrument names is found by its file name");
assert.equal(gdtfOf("ROBE SPOT 250.GDTF", found.gdtfs), spotFile, "and in any case");
assert.equal(gdtfOf("Other.gdtf", found.gdtfs), undefined);
assert.equal(spotFile?.name, "Robe Spot 250", "the fixture's name is the FixtureType's");
assert.equal(spotFile?.modes.find((m) => m.name === "Standard")?.footprint, 1, "Standard: footprint 1 (break 1 only; the 16-bit channel is on break 2)");
assert.equal(modeOf(spot, spotFile!)?.name, "Standard");
assert.equal(modeOf({ ...spot, mode: "" }, spotFile!)?.name, "Standard", "no GDTFMode: the first mode");
assert.equal(modeOf({ ...spot, mode: "Nope" }, spotFile!), undefined);
assert.deepEqual(mvrWarnings(spot, spotFile!), [], "break 2 of Standard is the file's break 1: given, so no warning");
const noBreak: MvrFixture = { ...spot, breaks: [] };
assert.deepEqual(mvrWarnings(noBreak, spotFile!), ["Spot: mode Standard uses DMX break 2, which the file gives no Address for"]);
assert.deepEqual(mvrWarnings({ ...spot, mode: "Nope" }, spotFile!), ["Spot: its GDTF has no mode named Nope"]);
assert.deepEqual(mvrWarnings({ ...spot, mode: "Basic", breaks: [] }, spotFile!), [], "Basic uses break 1 only: no breaks to give");

// the public files, when MVR_SAMPLES names a folder: one row per .mvr file
const samples = process.env.MVR_SAMPLES;
if (samples) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : name.toLowerCase().endsWith(".mvr") ? [p] : [];
    });
  for (const path of walk(samples).sort()) {
    const name = path.split("/").pop() ?? path;
    try {
      const files = unzip(new Uint8Array(readFileSync(path)));
      const sceneName = [...files.keys()].find((n) => /(^|\/)GeneralSceneDescription\.xml$/i.test(n));
      const scene = sceneName ? new TextDecoder().decode(files.get(sceneName)!()) : "";
      const fixtures = parseMvr(scene);
      const { gdtfs, warnings } = gdtfsOf(files);
      const tilted = fixtures.filter((f) => f.rotation.some((v, i) => v !== (i % 4 === 0 ? 1 : 0))).length;
      const withMode = fixtures.filter((f) => f.mode !== "").length;
      // a rotation is orthonormal: its rows (and so its columns) are unit vectors at right angles
      const orthonormal = fixtures.filter((f) => {
        const r = f.rotation;
        const dot = (a: number, b: number): number => r[a * 3] * r[b * 3] + r[a * 3 + 1] * r[b * 3 + 1] + r[a * 3 + 2] * r[b * 3 + 2];
        return Math.abs(dot(0, 0) - 1) < 1e-4 && Math.abs(dot(1, 1) - 1) < 1e-4 && Math.abs(dot(2, 2) - 1) < 1e-4 && Math.abs(dot(0, 1)) < 1e-4 && Math.abs(dot(0, 2)) < 1e-4 && Math.abs(dot(1, 2)) < 1e-4;
      }).length;
      const withBreaks = fixtures.filter((f) => f.breaks.length > 0).length;
      const checked = fixtures.map((f) => ({ f, g: gdtfOf(f.spec, gdtfs) })).filter((x) => x.g);
      const warned = checked.flatMap((x) => mvrWarnings(x.f, x.g!));
      console.log(
        `row ${name} | scene ${sceneName ?? "none"} | instruments ${fixtures.length} | rotated ${tilted} (orthonormal ${orthonormal}) | GDTFMode ${withMode} | breaks 1+ ${withBreaks} | GDTF in archive ${gdtfs.size} | instruments with GDTF ${checked.length} | warnings ${warnings.length + warned.length}`,
      );
      for (const w of [...warnings, ...warned].slice(0, 4)) console.log(`   warn: ${w}`);
    } catch (e) {
      console.log(`row ${name} | refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log("mvr.check.ts: all checks passed");
