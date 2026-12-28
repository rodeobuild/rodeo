// Checks the GDTF reader under Node. Run from web/:
//   npx tsx packages/gdtf/src/gdtf.check.ts
// Each .gdtf is built here, in memory, as a zip of description.xml (and a glTF model for one part), so the checks run with
// no files. The fixture: two DMX modes (one with a gap in its offsets, one with a second break), a Position matrix with
// its translation in the fourth column, primitives (a box, a cylinder), a glTF model turned from y up to z up, a missing
// model file, a GeometryReference, a reference loop, a bad Position, and a beam whose parts are tagged "Beam".
// GDTF_SAMPLES=<folder> also walks a folder of public .gdtf files, one row per file (its DataVersion, modes, footprint,
// parts, faces, power and what it could not read); every file must read or be refused with an Error, never crash.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import { parseGdtf, parseXml, unescapeXml, type GdtfFixture, type GdtfGeometry } from "./read.ts";
import { gdtfSpec } from "./info.ts";
import type { MeshPart } from "@rodeo.build/format";
import { faceCount, facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = new TextEncoder();
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** A binary glTF (.glb) with one triangle per list of three points, its positions as the file gives them (y up). */
function glb(positions: number[][]): Uint8Array {
  const bin = new Uint8Array(positions.length * 12);
  const bv = new DataView(bin.buffer);
  positions.forEach((p, i) => p.forEach((v, j) => bv.setFloat32((i * 3 + j) * 4, v, true)));
  const json = enc.encode(
    JSON.stringify({
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: positions.length, type: "VEC3" }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }],
      buffers: [{ byteLength: bin.length }],
    }),
  );
  const padded = json.length + ((4 - (json.length % 4)) % 4);
  const jsonPadded = new Uint8Array(padded).fill(0x20);
  jsonPadded.set(json);
  const total = 12 + 8 + padded + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, padded, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonPadded, 20);
  const at = 20 + padded;
  dv.setUint32(at, bin.length, true);
  dv.setUint32(at + 4, 0x004e4942, true);
  out.set(bin, at + 8);
  return out;
}

const DESCRIPTION = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<GDTF DataVersion="1.2">
  <FixtureType Name="Test Spot" ShortName="TS" LongName="Test Spot 250" Manufacturer="Rodeo Check" Description="a &amp; b" FixtureTypeID="AAAA-1" RefFT="" Thumbnail="thumbnail">
    <AttributeDefinitions><Attributes><Attribute Name="Pan" Feature="Position.Pan" PhysicalUnit="Angle" Pretty="Pan"/></Attributes></AttributeDefinitions>
    <Wheels>
      <Wheel Name="Gobo 1">
        <Slot Name="Open"/>
        <Slot Name="Star" MediaFileName="star.png" Color="0.312700,0.329000,100.000000"/>
      </Wheel>
    </Wheels>
    <PhysicalDescriptions>
      <ColorSpace Mode="sRGB" Name=""/>
      <Emitters>
        <Emitter Name="White" Color="0.312700,0.329000,100.000000" DiodePart="" DominantWaveLength="0.000000"/>
      </Emitters>
      <Properties><OperatingTemperature High="40.000000" Low="0.000000"/><Weight Value="7.500000"/><LegHeight Value="0.000000"/></Properties>
    </PhysicalDescriptions>
    <Models>
      <Model Name="Body" File="" PrimitiveType="Cube" Length="0.2" Width="0.3" Height="0.4"/>
      <Model Name="Yoke" File="" PrimitiveType="Cylinder" Length="0.1" Width="0.1" Height="0.2"/>
      <Model Name="Beam" File="" PrimitiveType="Cube" Length="0.01" Width="0.01" Height="0.01"/>
      <Model Name="Ball" File="ball" PrimitiveType="Undefined" Length="1" Width="1" Height="1"/>
      <Model Name="Missing" File="nothere" PrimitiveType="Cube" Length="0.1" Width="0.1" Height="0.1"/>
      <Model Name="Big" File="ball" PrimitiveType="Undefined" Length="0.001" Width="0.001" Height="0.001"/>
    </Models>
    <Geometries>
      <Geometry Name="Body" Model="Body" Position="{1.000000,0.000000,0.000000,0.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.000000}{0,0,0,1}">
        <Geometry Name="Yoke" Model="Yoke" Position="{1.000000,0.000000,0.000000,0.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.400000}{0,0,0,1}">
          <Beam Name="Beam" Model="Beam" LampType="LED" BeamType="Wash" BeamAngle="20.000000" FieldAngle="40.000000" LuminousFlux="1000.000000" ColorTemperature="6000.000000" PowerConsumption="216.000000" Position="{1.000000,0.000000,0.000000,0.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.200000}{0,0,0,1}"/>
        </Geometry>
      </Geometry>
      <Geometry Name="Glb" Model="Ball" Position="{0.000000,-1.000000,0.000000,2.000000}{1.000000,0.000000,0.000000,3.000000}{0.000000,0.000000,1.000000,4.000000}{0,0,0,1}"/>
      <Geometry Name="Big" Model="Big" Position="{1.000000,0.000000,0.000000,0.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.000000}{0,0,0,1}"/>
      <Geometry Name="Missing" Model="Missing" Position="{1.000000,0.000000,0.000000,0.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.000000}{0,0,0,1}"/>
      <GeometryReference Name="Ref" Geometry="Body" Position="{1.000000,0.000000,0.000000,5.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.000000}{0,0,0,1}"/>
      <Geometry Name="Loop" Position="{1.000000,0.000000,0.000000,0.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.000000}{0,0,0,1}">
        <GeometryReference Name="Self" Geometry="Loop" Position="{1.000000,0.000000,0.000000,0.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.000000}{0,0,0,1}"/>
      </Geometry>
      <Geometry Name="Skewed" Model="Body" Position="{1.000000,0.000000,0.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.000000}{0,0,0,1}"/>
    </Geometries>
    <DMXModes>
      <DMXMode Name="Standard" Geometry="Body">
        <DMXChannels>
          <DMXChannel DMXBreak="1" Geometry="Body" Highlight="None" InitialFunction="Body_Pan.Pan.Pan 1" Offset="1,2">
            <LogicalChannel Attribute="Pan" DMXChangeTimeLimit="0.000000" Master="None" MibFade="0.000000" Snap="No">
              <ChannelFunction Attribute="Pan" Name="Pan" DMXFrom="0/2" Default="32768/2" PhysicalFrom="0.000000" PhysicalTo="540.000000"/>
            </LogicalChannel>
          </DMXChannel>
          <DMXChannel DMXBreak="1" Geometry="Beam" Highlight="255/1" InitialFunction="Beam_Dimmer.Dimmer.Dimmer 1" Offset="3">
            <LogicalChannel Attribute="Dimmer"/>
          </DMXChannel>
          <DMXChannel DMXBreak="1" Geometry="Beam" Highlight="None" Offset="None"/>
          <DMXChannel DMXBreak="1" Geometry="Beam" Highlight="None" Offset=""/>
          <DMXChannel DMXBreak="2" Geometry="Beam" Highlight="None" Offset="1"/>
        </DMXChannels>
      </DMXMode>
      <DMXMode Name="Gap" Geometry="Body">
        <DMXChannels>
          <DMXChannel DMXBreak="1" Geometry="Body" Offset="1"/>
          <DMXChannel DMXBreak="1" Geometry="Body" Offset="3"/>
        </DMXChannels>
      </DMXMode>
    </DMXModes>
  </FixtureType>
</GDTF>`;

const CUBE_HALF_X = 0.1;
const CUBE_HALF_Y = 0.15;

/** The archive of the fixture above: its description and the glTF model named "ball". */
function fixtureZip(description = DESCRIPTION, stored = false): Uint8Array {
  const triangle = [
    [0, 1, 0],
    [1, 1, 0],
    [0, 1, 1],
  ];
  return zipFiles(
    [
      ["description.xml", enc.encode(description)],
      ["models/glb/ball.glb", glb(triangle)],
    ],
    stored,
  );
}

const fx: GdtfFixture = parseGdtf(fixtureZip());

// ---- XML reader -------------------------------------------------------------------

const tree = parseXml('<?xml version="1.0"?><!-- c --><a x="1 &amp; 2" y=\'q\'><b/>text &lt;3&gt;<c></c></a>');
const a = tree.children[0];
check(a?.name === "a" && a.attrs.x === "1 & 2" && a.attrs.y === "q", "XML: attributes read, entities and single quotes");
check(a?.children.map((c) => c.name).join(",") === "b,c" && a?.text === "text <3>", "XML: children and text read, comments and declarations left out");
check(parseXml("<a><b></a>").children[0]?.children.length === 1, "XML: a damaged file still gives its readable part (open tags closed at the end)");
check(unescapeXml("&#65;&#x42;&amp;") === "AB&", "XML: character references and &amp; read");
// a tag's quoted attribute may hold a ">" (the public MVR files name a Symdef "32ACEE->6 Schuku"): the tag does not end there
const quoted = parseXml('<a name="32ACEE->6 Schuku" x=\'1 > 0\'><b/></a>').children[0];
check(quoted?.attrs.name === "32ACEE->6 Schuku" && quoted.attrs.x === "1 > 0" && quoted.children.map((c) => c.name).join(",") === "b", "XML: a > inside quoted attribute values stays in its tag");

// ---- detection --------------------------------------------------------------------

/** A zip with one stored file, its local header only: the file name is followed directly by `data`. */
function localZip(name: string, data: string): Uint8Array {
  const n = enc.encode(name);
  const d = enc.encode(data);
  const out = new Uint8Array(30 + n.length + d.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(4, 20, true);
  v.setUint32(18, d.length, true);
  v.setUint32(22, d.length, true);
  v.setUint16(26, n.length, true);
  out.set(n, 30);
  out.set(d, 30 + n.length);
  return out;
}
check(gdtfSpec.detect(localZip("description.xml", "xml data")) === true, "detect: a description.xml name followed by a letter is a GDTF");
check(gdtfSpec.detect(localZip("GeneralSceneDescription.xml", "<x/>")) === false, "detect: a GeneralSceneDescription.xml is not a GDTF");

// ---- description -------------------------------------------------------------------

check(fx.dataVersion === "1.2" && fx.name === "Test Spot" && fx.shortName === "TS" && fx.longName === "Test Spot 250", "FixtureType names and DataVersion read");
check(fx.manufacturer === "Rodeo Check" && fx.description === "a & b" && fx.fixtureTypeId === "AAAA-1" && fx.refFt === "" && fx.thumbnail === "thumbnail", "FixtureType manufacturer, description, ID, RefFT and thumbnail read");
check(fx.colorSpace === "sRGB", "ColorSpace mode read");
check(fx.emitters.length === 1 && fx.emitters[0].name === "White" && near(fx.emitters[0].color?.x ?? NaN, 0.3127) && near(fx.emitters[0].color?.luminance ?? NaN, 100), "Emitter colour read as xyY with Y in per cent");
check(fx.wheels.length === 1 && fx.wheels[0].slots.length === 2 && fx.wheels[0].slots[1].mediaFileName === "star.png" && fx.wheels[0].slots[0].mediaFileName === "", "Wheel slots read, with the gobo's MediaFileName");
check(fx.weightKg === 7.5, "Properties/Weight read in kilograms");
check(fx.powerW === 216, "power: the beam's PowerConsumption (no Properties/PowerConsumption in this file)");
check(fx.models.length === 6 && fx.models[0].primitive === "Cube" && fx.models[1].primitive === "Cylinder" && fx.models[0].length === 0.2, "Models read with their dimensions");

// ---- DMX modes -------------------------------------------------------------------------

const std = fx.modes.find((m) => m.name === "Standard");
const gap = fx.modes.find((m) => m.name === "Gap");
check(fx.modes.length === 2 && std?.geometry === "Body", "two DMX modes read, Standard's geometry is Body");
check(std?.footprint === 3 && std.addresses === 3, "Standard: footprint 3 (offsets 1,2 for a 16-bit channel and 3 for a dimmer), three addresses");
check(std?.breaks.join(",") === "1,2", "Standard: its channels are on DMX breaks 1 and 2");
check(std?.channels[0].offsets.join(",") === "1,2" && std.channels[0].attribute === "Pan", "a 16-bit channel takes two offsets and its logical attribute");
check(std?.channels[2].offsets.length === 0 && std.channels[3].offsets.length === 0, "a channel with Offset None or empty takes no address");
check(gap?.footprint === 3 && gap.addresses === 2, "Gap: footprint 3 but two addresses, when offset 2 is skipped");

// ---- geometry tree -----------------------------------------------------------------------

const body: GdtfGeometry | undefined = fx.geometries.find((g) => g.name === "Body");
const yoke = body?.children[0];
const beam = yoke?.children[0];
check(body?.kind === "Geometry" && yoke?.name === "Yoke" && beam?.kind === "Beam", "the geometry tree: Body, its Yoke, the Yoke's Beam");
check(beam?.beam?.beamAngle === 20 && beam.beam.powerW === 216 && beam.beam.lampType === "LED", "a Beam's angles, lamp and power read");
check(body?.matrix[3] === 0 && yoke?.matrix[11] === 0.4 && beam?.matrix[11] === 0.2, "a Position's translation is the fourth column of the first three rows");

// ---- 3D look ---------------------------------------------------------------------------------

const bounds = (parts: readonly MeshPart[]): { min: number[]; max: number[] } => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const f of facesOf(p)) for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
    min[k] = Math.min(min[k], f[i + k]);
    max[k] = Math.max(max[k], f[i + k]);
  }
  return { min, max };
};
const parts = (name: string): MeshPart[] => fx.mesh.parts.filter((p) => p.name === name);

check(fx.mesh.frame?.mm === 1000 && fx.mesh.frame.yUp === false, "the mesh is in metres, z up");
const bodyB = bounds(parts("Body"));
check(near(bodyB.min[0], -CUBE_HALF_X) && near(bodyB.max[0], CUBE_HALF_X + 5) && near(bodyB.min[1], -CUBE_HALF_Y) && near(bodyB.max[2], 0.4),
  "Body is a box of 0.2 x 0.3 x 0.4 m from z 0, and its GeometryReference places a second copy 5 m along x");
// the reference copies Body with all it holds, so the yoke and the beam come twice: at the origin and 5 m along x
const yokeParts = parts("Yoke");
const yokeB = bounds(yokeParts.filter((p) => facesOf(p).some((f) => f.some((v, i) => i % 3 === 0 && v < 1))));
check(yokeParts.length === 2 && near(yokeB.min[2], 0.4) && near(yokeB.max[2], 0.6) && near(yokeB.max[0], 0.05), "Yoke is a cylinder of 0.1 m across standing on the body's top (z 0.4 to 0.6), and the reference holds a copy of it");
const beamParts = parts("Beam");
const beamB = bounds(beamParts.filter((p) => facesOf(p).some((f) => f.some((v, i) => i % 3 === 0 && v < 1))));
check(beamParts.length === 2 && beamParts.every((p) => p.tag === "Beam") && near(beamB.min[2], 0.6) && near(beamB.max[2], 0.61), "the beam is tagged Beam and stands at z 0.6 (yoke 0.4 plus its own 0.2) up to its 0.01 m height");
check(parts("Body").every((p) => p.tag === undefined), "parts that are not beams carry no tag");
const ballFaces = parts("Glb").flatMap((p) => facesOf(p));
const pts: number[][] = [];
for (const f of ballFaces) for (let i = 0; i < f.length; i += 3) pts.push([f[i], f[i + 1], f[i + 2]]);
const want = [[2, 3, 5], [2, 4, 5], [3, 3, 5]];
check(want.every((w) => pts.some((p) => near(p[0], w[0]) && near(p[1], w[1]) && near(p[2], w[2]))),
  "the glTF model is turned from y up to z up, then placed by its matrix (its points land at (2,3,5), (2,4,5), (3,3,5))");
const missB = bounds(parts("Missing"));
check(near(missB.min[0], -0.05) && near(missB.max[0], 0.05), "a model whose file is not in the archive is drawn as its primitive, with a warning");
check(fx.warnings.some((w) => w.includes("nothere")), "the missing model file is named in the warnings");
check(fx.warnings.some((w) => w.includes("loop")), "a GeometryReference that loops back is left out, not followed forever (warned)");
check(fx.warnings.some((w) => w.includes("Position") && w.includes("Skewed")), "a Position that is not four rows of four is placed at the origin, with a warning");
check(fx.powerW === 216 && fx.geometries.length >= 7, "the geometry tree keeps every top geometry");
const bigB = bounds(parts("Big"));
check(near(bigB.max[0] - bigB.min[0], 0.001, 1e-9) && near(bigB.max[1] - bigB.min[1], 0.001, 1e-9), `a model whose file is another size is scaled to its declared Length and Width, as the spec says (${bigB.min} .. ${bigB.max})`);
check(!fx.warnings.some((w) => w.startsWith("model Ball")), "a model the size it declares (the glTF ball, 1 m) is not warned about");

// ---- modes of the fixture through the archive kinds ------------------------------------------

check(parseGdtf(fixtureZip(DESCRIPTION, true)).modes.length === 2, "a stored (uncompressed) zip reads the same");
check(throwsWith(() => parseGdtf(enc.encode("not a zip at all, just words")), "isn't a zip archive"), "bytes that are not a zip are refused with an Error");
check(throwsWith(() => parseGdtf(zipFiles([["readme.txt", enc.encode("hi")]])), "no description.xml"), "a zip with no description.xml is refused");
check(throwsWith(() => parseGdtf(zipFiles([["description.xml", enc.encode("<foo/>")]])), "not a GDTF document"), "a description that is not GDTF is refused");
check(throwsWith(() => parseGdtf(zipFiles([["description.xml", enc.encode('<GDTF DataVersion="1.2"></GDTF>')]])), "no FixtureType"), "a GDTF with no FixtureType is refused");
const damaged = parseGdtf(zipFiles([["description.xml", enc.encode('<GDTF DataVersion="1.0"><FixtureType Name="Cut"><Models><Model Name="A" PrimitiveType="Cube" Length="1" Width="1" Height="1"/><Model Name="B" PrimitiveType="Cu')]]));
check(damaged.name === "Cut" && damaged.models.length === 1, "a description cut off in the middle of a tag still gives its complete elements");
const noVersion = parseGdtf(zipFiles([["description.xml", enc.encode('<GDTF><FixtureType Name="NoVersion"/></GDTF>')]]));
check(noVersion.dataVersion === "" && noVersion.warnings.some((w) => w.includes("DataVersion")), "a file with no DataVersion reads, with a warning");

// ---- a model whose Width and Height are its diagonal (Vectorworks Custom GDTFs): kept in proportion ----------
// The mesh is 0.2 x 0.4 x 0.3 m (x, y, z after the turn to z up), and only Length (0.2) is right; Width and Height both say the
// diagonal, 0.5. Scaling each axis to its own number would stretch the mesh; it keeps its shape, with its Length matching.
const diagDescription = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<GDTF DataVersion="1.2"><FixtureType Name="Diag" ShortName="D" LongName="Diag" Manufacturer="Rodeo Check" Description="" FixtureTypeID="DDDD-1" RefFT="" Thumbnail="thumbnail"><Models><Model Name="Diag" File="diag" PrimitiveType="Undefined" Length="0.2" Width="0.5" Height="0.5"/></Models><Geometries><Geometry Name="Diag" Model="Diag" Position="{1.000000,0.000000,0.000000,0.000000}{0.000000,1.000000,0.000000,0.000000}{0.000000,0.000000,1.000000,0.000000}{0,0,0,1}"/></Geometries></FixtureType></GDTF>`;
const diagPoints = [[0, 0, 0], [0.2, 0, 0], [0, 0.3, 0.4], [0.2, 0.3, 0.4], [0, 0.3, 0.4], [0.2, 0, 0]];
const diagSizeOf = (description: string): number[] => {
  const b = bounds(parseGdtf(zipFiles([["description.xml", enc.encode(description)], ["models/glb/diag.glb", glb(diagPoints)]])).mesh.parts);
  return [0, 1, 2].map((k) => b.max[k] - b.min[k]);
};
const diagSize = diagSizeOf(diagDescription);
check(near(diagSize[0], 0.2, 1e-6) && near(diagSize[1], 0.4, 1e-6) && near(diagSize[2], 0.3, 1e-6),
  `a model declaring Length 0.2 (right) and Width = Height 0.5 (the diagonal) keeps its 0.2 x 0.4 x 0.3 m shape (${diagSize.map((v) => v.toFixed(4)).join(" x ")})`);

// any other sizes are what the file asks for, though its Length is the mesh's: each axis is scaled to its own (the spec)
for (const [w, h] of [[0.5, 0.6], [0.25, 0.25], [0.4, 0.6]]) {
  const size = diagSizeOf(diagDescription.replace('Width="0.5" Height="0.5"', `Width="${w}" Height="${h}"`));
  check(near(size[0], 0.2, 1e-6) && near(size[1], w, 1e-6) && near(size[2], h, 1e-6), `Width ${w} and Height ${h} are kept as declared (${size.map((v) => v.toFixed(4)).join(" x ")})`);
}

// ---- public files ---------------------------------------------------------------------------

const samples = process.env.GDTF_SAMPLES;
if (samples) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : name.toLowerCase().endsWith(".gdtf") ? [p] : [];
    });
  const files = walk(samples).sort();
  let read = 0;
  let refused = 0;
  for (const path of files) {
    const name = path.split("/").pop() ?? path;
    try {
      const g = parseGdtf(new Uint8Array(readFileSync(path)));
      read++;
      const m = g.modes[0];
      console.log(
        `row ${name} | DataVersion ${g.dataVersion || "(none)"} | ${g.name} | modes ${g.modes.length} | footprint ${m?.footprint ?? "-"} (addresses ${m?.addresses ?? "-"}, breaks ${m?.breaks.join("/") || "-"}) | parts ${g.mesh.parts.length}, faces ${g.mesh.parts.reduce((n, p) => n + faceCount(p), 0)} | power ${g.powerW ?? "-"} W | warnings ${g.warnings.length} | skipped ${JSON.stringify(g.mesh.skipped)}`,
      );
    } catch (e) {
      refused++;
      console.log(`row ${name} | refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  check(read + refused === files.length && files.length > 0, `GDTF_SAMPLES: ${read} read, ${refused} refused with an Error, of ${files.length} files`);
}

console.log(failures === 0 ? "gdtf.check.ts: all checks passed" : `gdtf.check.ts: ${failures} failed`);
if (failures > 0) process.exit(1);
