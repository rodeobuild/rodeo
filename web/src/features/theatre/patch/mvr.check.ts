// Checks for mvr.ts, with the expected text worked out by hand in the comments. Run with:
//   npx tsx src/features/theatre/patch/mvr.check.ts

import assert from "node:assert/strict";
import type { Fixture } from "@rodeo.build/stage/fixture";
import { DEFAULT_STAGE } from "@rodeo.build/stage/stageFrame";
import { zipFiles } from "@rodeo.build/codecs";
import { unzip } from "@rodeo.build/codecs";
import { colourOf, gdtfOf, gdtfsOf, gdtfTypesOf, instrumentTypeOf, modeOf, mvrMembers, mvrWarnings, mvrXml, parseMvr, typeKeyOf, unescapeXml, uuidOf, type MvrFixture } from "./mvr.ts";
import { aimOf, mvrFixtureOf } from "./mvr.ts";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

// colour: no gel is white in CIE xyY (D65), Y 100 per cent, as "x,y,Y" with no braces (mvr.xsd's ColorCIE pattern)
assert.equal(colourOf(""), "0.3127,0.329,100");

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
    '<GeneralSceneDescription verMajor="1" verMinor="5" provider="Rodeo" providerVersion="1"><UserData><Data provider="Rodeo" ver="1"/></UserData><Scene><AUXData/><Layers>',
  ),
);
assert.ok(xml.includes('<Layer name="Box &amp; Boom" uuid="'), "the layer's name is escaped");
assert.ok(xml.includes('<Fixture name="Fresnel &amp; Co" uuid="'), "the instrument's name is escaped");
assert.ok(xml.includes("<Matrix>{1,0,0}{0,1,0}{0,0,1}{1200.5,-300,2500}</Matrix>"), "the matrix's origin is x, y and the lens height");
assert.ok(xml.includes("<GDTFSpec>Rodeo@Fresnel Co.gdtf</GDTFSpec>"), "the GDTF file is maker@name, in the characters GDTF names allow");
assert.ok(xml.includes("<FixtureID>3</FixtureID><UnitNumber>3</UnitNumber>"));
assert.ok(xml.includes('<Addresses><Address break="0">522</Address></Addresses>'), "universe 2 address 10 is 522");
assert.equal(xml.split("<Addresses>").length - 1, 2, "B is unpatched, so it has no Addresses");
assert.equal(xml.split("<Fixture ").length - 1, 3);
assert.ok(xml.includes('<UserData/>') === false, "a named drawing has Rodeo's user data block");
assert.ok(mvrXml([B], frame, "  ").includes("<UserData/>"), "an empty name leaves the user data empty");

// round trip: positions, heights, units, addresses and layers come back as they went
const back = parseMvr(xml);
assert.equal(back.length, 3);
const byName = new Map(back.map((f) => [f.name, f]));
const IDENTITY_ROTATION = [1, 0, 0, 0, 1, 0, 0, 0, 1];
assert.deepEqual(byName.get("Fresnel & Co"), { name: "Fresnel & Co", x: 1200.5, y: -300, z: 2500, unit: "3", spec: "Rodeo@Fresnel Co.gdtf", address: 522, layer: "Box & Boom", rotation: IDENTITY_ROTATION, mode: "Default", breaks: [], fixtureTypeId: 0, customId: 0 });
assert.deepEqual(byName.get("Profile 26°"), { name: "Profile 26°", x: -2000, y: 8000, z: 6000, unit: "", spec: "Rodeo@Profile 26deg.gdtf", address: 0, layer: "1st Electric", rotation: IDENTITY_ROTATION, mode: "Default", breaks: [], fixtureTypeId: 0, customId: 0 });
assert.deepEqual(byName.get("PAR 64 NSP"), { name: "PAR 64 NSP", x: 3000.25, y: 1000, z: 4000.5, unit: "12", spec: "Rodeo@PAR 64 NSP.gdtf", address: 1, layer: "1st Electric", rotation: IDENTITY_ROTATION, mode: "Default", breaks: [], fixtureTypeId: 0, customId: 0 });

// the GDTF files an export holds: one per type; the same name with other figures gets a file (and a name) of its own
const B2 = fx("B2", { label: "Profile 26°", position: "1st Electric", watts: 575 });
const B3 = fx("B3", { label: "Profile 26°", position: "1st Electric", at: { x: 500, y: 8000 } });
const M = fx("M", { type: "spotmover", label: "Spot Mover", glyph: "moving", position: "Truss", footprint: 16, watts: 470, weightKg: 22, beamDeg: 15, fieldDeg: 22, lumens: 9000, universe: 1, address: 20 });
const typed = gdtfTypesOf([A, B, B2, B3, C, M]);
assert.deepEqual([...typed.types.keys()], ["Rodeo@Fresnel Co.gdtf", "Rodeo@Profile 26deg.gdtf", "Rodeo@Profile 26deg 2.gdtf", "Rodeo@PAR 64 NSP.gdtf", "Rodeo@Spot Mover.gdtf"]);
assert.equal(typed.specs.get("B3"), "Rodeo@Profile 26deg.gdtf", "B3 has B's figures, so B's file");
assert.equal(typed.specs.get("B2"), "Rodeo@Profile 26deg 2.gdtf");
assert.equal(typed.types.get("Rodeo@Profile 26deg 2.gdtf")?.name, "Profile 26° 2", "the second type's FixtureType is named apart too");
assert.equal(typed.types.get("Rodeo@Spot Mover.gdtf")?.key, "spotmover");
assert.equal(gdtfTypesOf([fx("V", { native: false, type: "Source Four 26deg" })]).types.values().next().value?.key, "", "a Vectorworks device's type name is not a catalogue key");
// two names that differ only in characters GDTF leaves out share no file
const odd = gdtfTypesOf([fx("O1", { label: "Fresnel & Co" }), fx("O2", { label: "Fresnel Co" })]);
assert.deepEqual([...odd.types.keys()], ["Rodeo@Fresnel Co.gdtf", "Rodeo@Fresnel Co 2.gdtf"]);

// an export's members, read back as an import reads them: every GDTFSpec names a GDTF in the archive, and Rodeo's
// GDTFs give back each instrument's type, footprint, power, weight and beam
const members = mvrMembers([A, B, B2, C, M], frame, "Show", "2026-12-06T12:00:00");
assert.equal(members[0][0], "GeneralSceneDescription.xml", "the scene comes first");
assert.equal(members.length, 6, "the scene and five GDTFs");
const exported = unzip(zipFiles(members));
const exportedScene = parseMvr(new TextDecoder().decode(exported.get("GeneralSceneDescription.xml")!()));
const exportedGdtfs = gdtfsOf(exported);
assert.deepEqual(exportedGdtfs.warnings, []);
assert.equal(exportedGdtfs.gdtfs.size, 5);
for (const f of exportedScene) {
  const g = gdtfOf(f.spec, exportedGdtfs.gdtfs);
  assert.ok(g, `${f.name}: its GDTFSpec ${f.spec} is in the archive`);
  assert.equal(g!.manufacturer, "Rodeo");
  assert.deepEqual(mvrWarnings(f, g!), [], `${f.name}: its mode Default is in its GDTF`);
}
const moverBack = exportedScene.find((f) => f.name === "Spot Mover")!;
const moverGdtf = gdtfOf(moverBack.spec, exportedGdtfs.gdtfs)!;
assert.equal(typeKeyOf(moverBack.spec, moverGdtf), "spotmover", "a Rodeo GDTF's ShortName is the catalogue key");
assert.equal(modeOf(moverBack, moverGdtf)?.footprint, 16);
assert.equal(moverGdtf.powerW, 470);
assert.equal(moverGdtf.weightKg, 22);
const profileBack = exportedScene.find((f) => f.spec === "Rodeo@Profile 26deg 2.gdtf")!;
assert.equal(gdtfOf(profileBack.spec, exportedGdtfs.gdtfs)!.powerW, 575, "the second Profile 26° type keeps its own power");
assert.equal(typeKeyOf("Rodeo@Fresnel Co.gdtf", { ...moverGdtf, shortName: "nothing-like-a-key" }), "fresnel1k", "an unknown ShortName: the GDTF name's keywords");
assert.equal(typeKeyOf("Robe Spot 250.gdtf", { ...moverGdtf, manufacturer: "Robe", shortName: "parnsp" }), "spotmover", "another maker's ShortName is not a Rodeo key");
assert.equal(typeKeyOf("PAR 64.gdtf", undefined), "parnsp", "no GDTF: by keyword");

// the GDTF mode a drawing knows an instrument by is the one its MVR names and its GDTF holds; one it doesn't know writes Default
const named = fx("N", { label: "Mode Test", mode: "Standard [Lamp Dmx]" });
const namedArchive = unzip(zipFiles(mvrMembers([named, B], frame, "Show", "2026-12-06T12:00:00")));
const namedScene = parseMvr(new TextDecoder().decode(namedArchive.get("GeneralSceneDescription.xml")!()));
const namedBack = namedScene.find((f) => f.name === "Mode Test")!;
assert.equal(namedBack.mode, "Standard [Lamp Dmx]", "the GDTFMode is the mode the drawing knows");
assert.deepEqual(mvrWarnings(namedBack, gdtfOf(namedBack.spec, gdtfsOf(namedArchive).gdtfs)!), [], "and the GDTF it names has that mode");
assert.equal(namedScene.find((f) => f.name === "Profile 26°")!.mode, "Default", "an instrument whose mode the drawing doesn't know writes Default");

// the MVR fields an instrument keeps: its FixtureTypeId, its CustomId and the Addresses of breaks 1 and up, as they came in
const kept = fx("K", { label: "Kept IDs", universe: 2, address: 1, fixtureTypeId: 7, customId: 42, breaks: [{ break: 1, address: 530 }] });
const keptBack = parseMvr(mvrXml([kept], frame, "Keep")).find((f) => f.name === "Kept IDs")!;
assert.equal(keptBack.fixtureTypeId, 7, "FixtureTypeId is written and read back");
assert.equal(keptBack.customId, 42, "CustomId is written and read back");
assert.deepEqual(keptBack.breaks, [{ break: 1, address: 530 }], "break 1 comes back with its address");
assert.equal(keptBack.address, 513, "break 0 is still the instrument's own address");

// the Vectorworks class an instrument is on is its Classing: a Class in the scene's AUXData, named as the class, with the uuid
// the fixture refers to; the None class is not written
const classed = mvrXml([fx("K", { classIndex: 7 })], frame, "Show", new Map([[7, "Front Light"]]));
const classing = /<Classing>([^<]+)<\/Classing>/.exec(classed)?.[1];
assert.ok(classing && classed.includes(`<Class name="Front Light" uuid="${classing}"/>`), `an instrument's class is its Classing, listed in AUXData (${classing})`);
assert.ok(!/<Classing>/.test(mvrXml([fx("L", { classIndex: 0 })], frame, "Show", new Map([[0, "None"]]))), "the None class is not written");

// MVR_XSD and GDTF_XSD (the schemas of the GDTF share's mvr-spec and gdtf-spec) with VALIDATE (a python with lxml):
// the exported scene and every GDTF beside it validate against them
if (process.env.VALIDATE && process.env.MVR_XSD && process.env.GDTF_XSD) {
  const dir = mkdtempSync(join(tmpdir(), "mvr-check-"));
  const validate = (xsd: string, text: string, name: string): void => {
    const file = join(dir, name);
    writeFileSync(file, text);
    execFileSync(process.env.VALIDATE!, ["-I", "-c", "import sys;from lxml import etree;etree.XMLSchema(etree.parse(sys.argv[1])).assertValid(etree.parse(sys.argv[2]))", xsd, file]);
  };
  for (const [name, bytes] of members) {
    if (name.endsWith(".gdtf")) validate(process.env.GDTF_XSD, new TextDecoder().decode(unzip(bytes).get("description.xml")!()), `${name}.xml`);
    else validate(process.env.MVR_XSD, new TextDecoder().decode(bytes), name);
  }
  rmSync(dir, { recursive: true });
  console.log(`${members.length} members valid against ${process.env.MVR_XSD} and ${process.env.GDTF_XSD}`);
}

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
  { name: "Robe Spot 250", x: 10, y: 20, z: 30, unit: "7", spec: "Robe Spot 250.gdtf", address: 513, layer: "Truss 1", rotation: IDENTITY_ROTATION, mode: "", breaks: [], fixtureTypeId: 0, customId: 0 },
  { name: "Clamp", x: -5, y: -6, z: -7, unit: "", spec: "Par.gdtf", address: 0, layer: "Truss 1", rotation: IDENTITY_ROTATION, mode: "", breaks: [], fixtureTypeId: 0, customId: 0 },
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

// The beam: a fixture with the identity Matrix hangs pointing down, so it is focused on the floor directly below it; a
// beam along +X at the floor's height has an aim (0 degrees) and no focus; a beam tilted down meets the floor where
// the ray does, within 60 m; one that would meet it past 60 m, or that points up, has no focus.
{
  const at = (u: [number, number, number], v: [number, number, number], w: [number, number, number], o: [number, number, number]) => ({ origin: o, axes: [u, v, w] as const });
  const down = aimOf(at([1, 0, 0], [0, 1, 0], [0, 0, 1], [1000, 2000, 5000]));
  assert.deepEqual(down.focus, { x: 1000, y: 2000, z: 0 });
  assert.equal(down.aimDeg, undefined);
  const flat = aimOf(at([0, 1, 0], [-1, 0, 0], [-1, 0, 0], [0, 0, 3000]));
  assert.equal(flat.aimDeg, 0);
  assert.equal(flat.focus, undefined);
  const tilted = aimOf(at([1, 0, 0], [0, 1, 0], [-Math.SQRT1_2, 0, Math.SQRT1_2], [1000, 2000, 5000]));
  assert.ok(tilted.focus && Math.abs(tilted.focus.x - 6000) < 1e-6 && Math.abs(tilted.focus.y - 2000) < 1e-6, "a tilted beam meets the floor where its ray does");
  assert.ok(Math.abs((tilted.aimDeg ?? 1) - 0) < 1e-6);
  assert.equal(aimOf(at([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 100000])).focus, undefined, "a beam that meets the floor 100 m away is not focused");
  assert.equal(aimOf(at([1, 0, 0], [0, 1, 0], [0, 0, -1], [0, 0, 5000])).focus, undefined, "a beam pointing up is not focused");
  console.log("ok   the beam's aim and focus follow the Matrix (down, flat, tilted, 60 m, up)");
}

// The fixture adapter: an MVR scene object's place and data, as the editor's fixture reads them.
{
  const obj = {
    kind: "fixture" as const,
    name: "Par 1",
    uuid: "P1",
    groups: [] as string[],
    placement: { origin: [1500, -2000, 4200] as const, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const },
    parts: [],
    fixture: { spec: "Par.gdtf", mode: "Default", unit: "7", address: 513, breaks: [{ address: 0, break: 1 }], fixtureTypeId: 0, customId: 0, colour: "", gdtf: undefined },
  };
  const f = mvrFixtureOf(obj, "Front Truss");
  assert.equal(f.x, 1500);
  assert.equal(f.z, 4200);
  assert.equal(f.unit, "7");
  assert.equal(f.address, 513);
  assert.equal(f.layer, "Front Truss");
  assert.equal(f.breaks.length, 1);
  console.log("ok   an MVR fixture becomes the editor's fixture: place, unit, address, layer");
}

console.log("mvr.check.ts: all checks passed");
