// Checks the MVR reader under Node. Run from web/:
//   npx tsx packages/mvr/src/mvr.check.ts
// Each .mvr is built here, in memory, as a zip of GeneralSceneDescription.xml and the files it names: nested groups
// under a layer with a Matrix, the Matrix reading (groups are the images of the local axes), a Symbol of a Symdef in
// AUXData (whose Fixture must not be placed), a glTF mesh turned from y up metres to z up millimetres, a string address
// ("universe.address" and "universe-address"), a missing mesh, a bad member, a fixture with a GDTF, and a file with no
// fixtures. MVR_SAMPLES=<folder> also walks a folder of public .mvr files, one row per file; every file must read or be
// refused with an Error, never crash.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import { meshOf, mvr, readMvr, sceneParts, type MvrObject } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = new TextEncoder();
const near = (a: number, b: number, tol = 1e-3): boolean => Math.abs(a - b) <= tol;

/** A glTF 2.0 .glb with one triangle, in metres, y up: (0,0,0), (1,0,0), (0,1,0). */
function triangleGlb(): Uint8Array {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36 }],
  };
  let jsonBytes = enc.encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jb = new Uint8Array(jsonBytes.length + jsonPad).fill(0x20);
  jb.set(jsonBytes);
  const bin = new Uint8Array(pos.buffer);
  const total = 12 + 8 + jb.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jb.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jb, 20);
  const binAt = 20 + jb.length;
  dv.setUint32(binAt, bin.length, true);
  dv.setUint32(binAt + 4, 0x004e4942, true);
  out.set(bin, binAt + 8);
  return out;
}

/** A GDTF with one DMX mode and no geometry: enough for the reader to name it. */
function gdtfBytes(name: string): Uint8Array {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><GDTF DataVersion="1.1"><FixtureType Name="${name}" ShortName="${name}" Manufacturer="Test"><DMXModes><DMXMode Name="Default"><DMXChannels/></DMXMode></DMXModes></FixtureType></GDTF>`;
  return zipFiles([["description.xml", enc.encode(xml)]]);
}

/** One Fixture element. */
function fixture(name: string, matrix: string, opts: { spec?: string; mode?: string; fixtureId?: string; unit?: number; addresses?: string; color?: string } = {}): string {
  return [
    `<Fixture name="${name}" uuid="F-${name}">`,
    `<Matrix>${matrix}</Matrix>`,
    `<GDTFSpec>${opts.spec ?? ""}</GDTFSpec>`,
    `<GDTFMode>${opts.mode ?? ""}</GDTFMode>`,
    `<FixtureID>${opts.fixtureId ?? ""}</FixtureID>`,
    `<UnitNumber>${opts.unit ?? 0}</UnitNumber>`,
    opts.color ? `<Color>${opts.color}</Color>` : "",
    opts.addresses ?? "",
    "</Fixture>",
  ].join("");
}

/** A scene document around the given layers and AUXData. */
function scene(layers: string, aux = ""): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?><GeneralSceneDescription verMajor="1" verMinor="5" provider="Test" providerVersion="1"><UserData/><Scene><AUXData>${aux}</AUXData><Layers>${layers}</Layers></Scene></GeneralSceneDescription>`;
}

function mvrOf(files: [string, Uint8Array][]): Uint8Array {
  return zipFiles(files);
}

function find(objects: readonly MvrObject[], name: string): MvrObject | undefined {
  return objects.find((o) => o.name === name);
}

// 1. nested groups, a layer Matrix (elevation), and a Matrix reading: groups are the images of the local axes
{
  // the group turns the local X axis to world +Y (u = (0,1,0)); its child at local (1000, 0, 0) lands at (0, 1000, 0) + origin
  const xml = scene(
    `<Layer name="Bars" uuid="L1"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,3000}</Matrix><ChildList>` +
      `<GroupObject name="Outer" uuid="G1"><Matrix>{0,1,0}{-1,0,0}{0,0,1}{100,200,0}</Matrix><ChildList>` +
      `<GroupObject name="Inner" uuid="G2"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix><ChildList>` +
      fixture("Bar 1", "{1,0,0}{0,1,0}{0,0,1}{1000,0,0}", { unit: 4 }) +
      `</ChildList></GroupObject></ChildList></GroupObject>` +
      `</ChildList></Layer>`,
  );
  const s = readMvr(mvrOf([["GeneralSceneDescription.xml", enc.encode(xml)]]));
  const bar = find(s.layers[0].objects, "Bar 1");
  check(s.layers.length === 1 && s.layers[0].name === "Bars", "one layer, named as the file names it");
  check(bar !== undefined, "a fixture inside two nested groups is read");
  if (bar) {
    // outer: origin (100,200,0) + layer z 3000; inner is identity; the fixture's origin (1000,0,0) through the outer's axes
    // u = (0,1,0), v = (-1,0,0): local (1000,0,0) -> 1000 * u = (0,1000,0); plus the origin (100,200,3000) = (100, 1200, 3000)
    const [x, y, z] = bar.placement.origin;
    check(near(x, 100) && near(y, 1200) && near(z, 3000), `the placement is composed down the groups and the layer (got ${x}, ${y}, ${z})`);
    check(bar.groups.join("/") === "Outer/Inner", `its groups are listed outermost first (got ${bar.groups.join("/")})`);
    check(s.layers[0].placement.origin[2] === 3000, "the layer's Matrix is read as its placement");
  }
  check(s.version === "1.5" && s.provider === "Test", "the root's version and provider are read");
}

// 2. the Matrix reading on a rotated fixture axis: axes are the images of the local axes
{
  const xml = scene(
    `<Layer name="Rot" uuid="L2"><ChildList>` +
      fixture("Turned", "{0,1,0}{-1,0,0}{0,0,1}{0,0,0}", { unit: 1 }) +
      `</ChildList></Layer>`,
  );
  const s = readMvr(mvrOf([["GeneralSceneDescription.xml", enc.encode(xml)]]));
  const o = s.layers[0].objects[0];
  // local +Z is the third group: (0,0,1); the fixture's beam (local -Z) is (0,0,-1)
  check(o.placement.axes[0][1] === 1 && o.placement.axes[2][2] === 1, "the first group is the image of local X (its Y is 1)");
}

// 3. a Symbol of a Symdef in AUXData, a glTF mesh turned to z up in millimetres; a Fixture inside the Symdef is not placed
{
  const aux =
    `<Symdef uuid="SD1" name="Pipe"><ChildList>` +
    `<Geometry3D fileName="tri.glb"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix></Geometry3D>` +
    fixture("Inside Symdef", "{1,0,0}{0,1,0}{0,0,1}{5000,0,0}", { unit: 9 }) +
    `</ChildList></Symdef>`;
  const xml = scene(
    `<Layer name="Truss" uuid="L3"><ChildList>` +
      `<Truss name="Run" uuid="T1"><Matrix>{1,0,0}{0,1,0}{0,0,1}{2000,0,0}</Matrix><Geometries><Symbol uuid="S1" symdef="SD1"><Matrix>{1,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix></Symbol></Geometries></Truss>` +
      `</ChildList></Layer>`,
    aux,
  );
  const s = readMvr(mvrOf([["GeneralSceneDescription.xml", enc.encode(xml)], ["tri.glb", triangleGlb()]]));
  const t = find(s.layers[0].objects, "Run");
  check(t !== undefined && t.kind === "truss", "a Truss is read as a truss");
  if (t) {
    check(t.parts.length === 1, "its Symbol's Geometry3D gives one part");
    const xyz = t.parts[0].xyz;
    // the glb's (1,0,0) metres y up is (1000, 0, 0) mm z up; the truss's origin (2000,0,0) adds
    check(near(xyz[3], 3000) && near(xyz[4], 0) && near(xyz[5], 0), `the glTF point is in millimetres, z up, and placed (got ${xyz[3]}, ${xyz[4]}, ${xyz[5]})`);
    // the glb's (0,1,0) metres y up is (0, 0, 1000) mm z up
    check(near(xyz[7], 0) && near(xyz[8], 1000), "the glTF's y up becomes z up");
  }
  check(find(s.layers[0].objects, "Inside Symdef") === undefined, "a Fixture inside a Symdef in AUXData is not placed as an instrument");
}

// 4. addresses: absolute, universe.address and universe-address; a bad one is warned about and taken as 0
{
  const xml = scene(
    `<Layer name="Addr" uuid="L4"><ChildList>` +
      fixture("A", "{1,0,0}{0,1,0}{0,0,1}{0,0,0}", { addresses: '<Addresses><Address break="0">45</Address></Addresses>', unit: 1 }) +
      fixture("B", "{1,0,0}{0,1,0}{0,0,1}{0,0,0}", { addresses: '<Addresses><Address break="0">2.5</Address></Addresses>', unit: 2 }) +
      fixture("C", "{1,0,0}{0,1,0}{0,0,1}{0,0,0}", { addresses: '<Addresses><Address break="0">1-5</Address></Addresses>', unit: 3 }) +
      fixture("D", "{1,0,0}{0,1,0}{0,0,1}{0,0,0}", { addresses: '<Addresses><Address break="0">3.600</Address><Address break="1">7</Address></Addresses>', unit: 4 }) +
      `</ChildList></Layer>`,
  );
  const s = readMvr(mvrOf([["GeneralSceneDescription.xml", enc.encode(xml)]]));
  const obj = (n: string) => find(s.layers[0].objects, n)?.fixture;
  check(obj("A")?.address === 45, "an absolute address reads as itself (45)");
  check(obj("B")?.address === 512 + 5, "universe.address 2.5 reads as universe 2, address 5 (517)");
  check(obj("C")?.address === 5, "universe-address 1-5 reads as address 5 of universe 1");
  check(obj("D")?.address === 0 && obj("D")?.breaks.length === 1 && obj("D")?.breaks[0].address === 7, "a bad address is taken as 0 and warned; break 1 is kept");
  check(s.warnings.some((w) => w.includes("3.600")), "the bad address is in the warnings, not a refusal");
  check(obj("A")?.unit === "1" && obj("C")?.unit === "3", "the unit is the FixtureID, else the UnitNumber");
}

// 5. a missing mesh, a bad member, a fixture naming a GDTF it holds, and a GDTF that reads
{
  const xml = scene(
    `<Layer name="Mixed" uuid="L5"><ChildList>` +
      `<SceneObject name="Lost" uuid="O1"><Geometries><Geometry3D fileName="missing.3ds"/></Geometries></SceneObject>` +
      fixture("Par", "{1,0,0}{0,1,0}{0,0,1}{0,0,0}", { spec: "Par.gdtf", mode: "Default", unit: 5 }) +
      `</ChildList></Layer>`,
  );
  const s = readMvr(
    mvrOf([
      ["GeneralSceneDescription.xml", enc.encode(xml)],
      ["Par.gdtf", gdtfBytes("Par")],
      ["broken.gdtf", enc.encode("not a zip")],
    ]),
  );
  const lost = find(s.layers[0].objects, "Lost");
  check(lost !== undefined && lost.parts.length === 0, "an object whose mesh is missing is still read, with no parts");
  check(s.warnings.some((w) => w.includes("missing.3ds")), "the missing mesh is said in the warnings");
  check(s.warnings.some((w) => w.includes("broken.gdtf")), "a GDTF that won't read is said in the warnings");
  const par = find(s.layers[0].objects, "Par")?.fixture;
  check(par?.gdtf !== undefined && par.gdtf.name === "Par", "the fixture's GDTF is read by its spec's name");
  check(meshOf(s).parts.length === 0 && meshOf(s).warnings !== undefined, "the whole rig as a MeshFile has no parts here and keeps the warnings");
}

// 5b. a '>' inside a quoted attribute does not end the tag (the public files name a Symdef "32ACEE->6 Schuku")
{
  const aux = `<Symdef uuid="SD2" name="32ACEE->6 Schuku"><ChildList><Geometry3D fileName="tri.glb"/></ChildList></Symdef>`;
  const xml = scene(`<Layer name="Arrow" uuid="L7"><ChildList><Truss name="Run" uuid="T2"><Geometries><Symbol uuid="S2" symdef="SD2"/></Geometries></Truss></ChildList></Layer>`, aux);
  const s = readMvr(mvrOf([["GeneralSceneDescription.xml", enc.encode(xml)], ["tri.glb", triangleGlb()]]));
  check(find(s.layers[0].objects, "Run")?.parts.length === 1 && s.warnings.length === 0, "a '>' inside a quoted attribute does not end the tag, so its Symdef is found");
}

// 6. a file with no fixtures reads; the FormatLib gives its mesh; a file with no scene is refused with an Error
{
  const xml = scene(`<Layer name="Floor" uuid="L6"><ChildList><SceneObject name="Deck" uuid="O2"><Geometries><Geometry3D fileName="tri.glb"/></Geometries></SceneObject></ChildList></Layer>`);
  const bytes = mvrOf([["GeneralSceneDescription.xml", enc.encode(xml)], ["tri.glb", triangleGlb()]]);
  const s = readMvr(bytes);
  check(s.layers[0].objects.every((o) => o.fixture === undefined), "a file with no fixtures reads without any fixture");
  const model = mvr.read?.(bytes);
  check(model !== undefined && model.parts.length === 1 && model.parts[0].group === "Floor" && model.parts[0].name === "Deck", "the FormatLib gives the rig as one MeshFile, named and grouped by layer");
  check(model?.frame?.mm === 1 && model?.frame?.yUp === false, "its frame says millimetres, z up");
  check(sceneParts(s).length === 1, "sceneParts lists the same parts");
  let refused = false;
  try {
    readMvr(zipFiles([["other.xml", enc.encode("<a/>")]]));
  } catch (err) {
    refused = err instanceof Error && err.message.includes("GeneralSceneDescription");
  }
  check(refused, "an archive with no scene is refused with a plain Error");
  check(mvr.detect(bytes) && !mvr.detect(zipFiles([["description.xml", enc.encode("<GDTF/>")]])), "detect tells an MVR zip from a GDTF zip");
}

// 8. broken files: each one places what it can and says what it left out, or is refused in a plain sentence. Never a
// throw that is not an Error, and never a hang (each read is timed).
{
  type Outcome = { scene?: ReturnType<typeof readMvr>; refused?: string; ms: number; bad?: string };
  const tryRead = (bytes: Uint8Array): Outcome => {
    const t0 = performance.now();
    try {
      return { scene: readMvr(bytes), ms: performance.now() - t0 };
    } catch (err) {
      if (!(err instanceof Error)) return { ms: performance.now() - t0, bad: `threw ${String(err)}, not an Error` };
      return { refused: err.message, ms: performance.now() - t0 };
    }
  };
  const tri = triangleGlb();
  const sceneBytes = (layers: string, aux = "", extra: [string, Uint8Array][] = []) =>
    mvrOf([["GeneralSceneDescription.xml", enc.encode(scene(layers, aux))], ["tri.glb", tri], ...extra]);
  const one = (xml: string): ReturnType<typeof tryRead> => tryRead(sceneBytes(xml));

  // a cut-off zip: refused in a sentence, or read as far as it goes; never thrown raw
  const whole = sceneBytes(`<Layer name="Floor" uuid="L8"><ChildList><SceneObject name="Deck" uuid="O8"><Geometries><Geometry3D fileName="tri.glb"/></Geometries></SceneObject></ChildList></Layer>`);
  for (const cut of [10, 60, Math.floor(whole.length / 2), whole.length - 30]) {
    const o = tryRead(whole.slice(0, cut));
    check(!o.bad && o.ms < 2000 && (o.scene !== undefined || (o.refused ?? "").length > 0), `a zip cut at ${cut} of ${whole.length} bytes is read or refused in a sentence (${o.refused ?? "read"})`);
  }

  // not a zip, and a zip with no scene description
  const junk = tryRead(enc.encode("this is not a zip file at all"));
  check(!junk.bad && junk.refused !== undefined, `a file that is not a zip is refused in a sentence (${junk.refused})`);
  const noScene = tryRead(zipFiles([["readme.txt", enc.encode("hello")]]));
  check(!noScene.bad && noScene.refused?.includes("GeneralSceneDescription") === true, "a zip with no GeneralSceneDescription.xml is refused in a sentence");

  // damaged XML: whatever it holds that reads is placed, and it never throws
  const bad = tryRead(mvrOf([["GeneralSceneDescription.xml", enc.encode('<GeneralSceneDescription verMajor="1"><Scene><Layers><Layer name="Cut" uuid="L9"><ChildList><Fixture name="F" uuid="F9"><Matrix>{1,0,0}{0,1,0}{0,0,1}{5,6')]]));
  check(!bad.bad && bad.ms < 2000 && (bad.scene !== undefined || bad.refused !== undefined), "damaged XML is read as far as it goes, or refused in a sentence");

  // a missing GDTF: the fixture is placed without its look, and the file says so
  const noGdtf = one(`<Layer name="Rig" uuid="L10"><ChildList>${fixture("Par", "{1,0,0}{0,1,0}{0,0,1}{0,0,0}", { spec: "Missing.gdtf", unit: 1, addresses: "<Addresses><Address break=\"0\">1</Address></Addresses>" })}</ChildList></Layer>`);
  check(noGdtf.scene?.layers[0].objects.length === 1 && noGdtf.scene.warnings.some((w) => w.includes("Missing.gdtf") && w.includes("not in the archive")), "a fixture whose GDTF is missing is placed and the missing file is said");

  // a missing mesh, and a damaged mesh: placed without them, and said
  const missing = one(`<Layer name="Floor" uuid="L11"><ChildList><SceneObject name="Gone" uuid="O11"><Geometries><Geometry3D fileName="gone.glb"/></Geometries></SceneObject></ChildList></Layer>`);
  check(missing.scene?.layers[0].objects[0]?.parts.length === 0 && missing.scene.warnings.some((w) => w.includes("gone.glb")), "a missing mesh is left out and said");
  const damaged = tryRead(sceneBytes(`<Layer name="Floor" uuid="L12"><ChildList><SceneObject name="Broke" uuid="O12"><Geometries><Geometry3D fileName="broke.glb"/></Geometries></SceneObject><SceneObject name="Old" uuid="O13"><Geometries><Geometry3D fileName="old.3ds"/></Geometries></SceneObject></ChildList></Layer>`, "", [["broke.glb", enc.encode("glTF but not really, cut")], ["old.3ds", new Uint8Array([1, 2, 3, 4, 5])]]));
  check(!damaged.bad && damaged.scene?.layers[0].objects.length === 2 && damaged.scene.warnings.filter((w) => w.includes("could not be read")).length >= 1, "a damaged .glb and a damaged .3ds are left out and said; the rest reads");

  // a symbol that holds itself: cut where it comes back, and said
  const loopXml = scene(`<Layer name="Loop" uuid="L14"><ChildList><SceneObject name="Spin" uuid="O14"><Geometries><Symbol uuid="S14" symdef="SD14"/></Geometries></SceneObject></ChildList></Layer>`, `<Symdef uuid="SD14" name="Self"><ChildList><Geometry3D fileName="tri.glb"/><Symbol uuid="S14b" symdef="SD14"/></ChildList></Symdef>`);
  const loop = tryRead(mvrOf([["GeneralSceneDescription.xml", enc.encode(loopXml)], ["tri.glb", tri]]));
  check(!loop.bad && loop.ms < 2000 && loop.scene?.layers[0].objects[0]?.parts.length === 1 && loop.scene.warnings.some((w) => w.includes("holds itself")), `a symbol that holds itself is cut where it comes back (${Math.round(loop.ms)} ms)`);

  // a symbol that doubles itself many times over: stopped at the part budget, and said, not a hang
  let bomb = `<Symdef uuid="B0" name="b0"><ChildList><Geometry3D fileName="tri.glb"/></ChildList></Symdef>`;
  for (let k = 1; k <= 24; k++) bomb += `<Symdef uuid="B${k}" name="b${k}"><ChildList><Symbol uuid="X${k}a" symdef="B${k - 1}"/><Symbol uuid="X${k}b" symdef="B${k - 1}"/></ChildList></Symdef>`;
  const bombXml = scene(`<Layer name="Bomb" uuid="L15"><ChildList><SceneObject name="Big" uuid="O15"><Geometries><Symbol uuid="S15" symdef="B24"/></Geometries></SceneObject></ChildList></Layer>`, bomb);
  const boom = tryRead(mvrOf([["GeneralSceneDescription.xml", enc.encode(bombXml)], ["tri.glb", tri]]));
  check(!boom.bad && boom.ms < 20000 && boom.scene?.warnings.some((w) => w.includes("more than")) === true, `a symbol that doubles itself 24 times is stopped at the part budget (${Math.round(boom.ms)} ms)`);

  // a matrix with a NaN, or of the wrong length: the object is left out and said; its neighbours are placed
  const nan = one(`<Layer name="Odd" uuid="L16"><ChildList><SceneObject name="NaN one" uuid="O16"><Matrix>{NaN,0,0}{0,1,0}{0,0,1}{0,0,0}</Matrix></SceneObject><SceneObject name="Short" uuid="O17"><Matrix>{1,0}{0,1,0}{0,0,1}{0,0,0}</Matrix></SceneObject><SceneObject name="Fine" uuid="O18"/></ChildList></Layer>`);
  const nanNames = (nan.scene?.layers[0].objects ?? []).map((o) => o.name);
  check(nanNames.join(",") === "Fine" && (nan.scene?.warnings.filter((w) => w.includes("Matrix")).length ?? 0) === 2, "an object with a NaN or short Matrix is left out and said; the next object is placed");

  // a fixture with no address: placed without one, and said
  const noAddr = one(`<Layer name="Rig" uuid="L19"><ChildList>${fixture("NoAddr", "{1,0,0}{0,1,0}{0,0,1}{0,0,0}", { unit: 4 })}</ChildList></Layer>`);
  check(noAddr.scene?.layers[0].objects[0]?.fixture?.address === 0 && (noAddr.scene?.warnings ?? []).some((w) => w.includes("no DMX address")), "a fixture with no address is placed without one and said");

  // two layers with one name: both read, in order
  const twins = one(`<Layer name="Same" uuid="L20"><ChildList><Fixture name="A" uuid="A20"/></ChildList></Layer><Layer name="Same" uuid="L21"><ChildList><Fixture name="B" uuid="B21"/></ChildList></Layer>`);
  check(twins.scene?.layers.length === 2 && twins.scene.layers.every((l) => l.name === "Same"), "two layers with one name both read, in order");

  // an empty scene: no layers, nothing to place, no throw
  const empty = one("");
  check(!empty.bad && empty.scene?.layers.length === 0, "an empty scene reads with no layers");
  const emptyLayers = tryRead(mvrOf([["GeneralSceneDescription.xml", enc.encode(`<?xml version="1.0"?><GeneralSceneDescription verMajor="1" verMinor="5" provider="T" providerVersion="1"><Scene><Layers/></Scene></GeneralSceneDescription>`)]]));
  check(emptyLayers.scene?.layers.length === 0, "a scene with empty Layers reads with no layers");
}

// 7. the public files, when MVR_SAMPLES names their folder: one row per file; every file reads or is refused with an Error
const samples = process.env.MVR_SAMPLES;
if (samples) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.mvr$/i.test(n) ? [p] : [];
    });
  for (const path of walk(samples)) {
    const t0 = performance.now();
    try {
      const s = readMvr(new Uint8Array(readFileSync(path)));
      const objects = s.layers.flatMap((l) => l.objects);
      const kinds = objects.reduce<Record<string, number>>((n, o) => ({ ...n, [o.kind]: (n[o.kind] ?? 0) + 1 }), {});
      const parts = objects.reduce((n, o) => n + o.parts.length, 0);
      console.log(
        `row ${path.split("/").pop()} version=${s.version} provider=${s.provider} layers=${s.layers.length} objects=${objects.length} ${JSON.stringify(kinds)} parts=${parts} gdtfs=${s.gdtfs.size} warnings=${s.warnings.length} ms=${(performance.now() - t0).toFixed(0)}`,
      );
    } catch (err) {
      console.log(`row ${path.split("/").pop()} refused: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
