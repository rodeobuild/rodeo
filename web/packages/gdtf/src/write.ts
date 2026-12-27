// GDTF fixture files for the instruments of an MVR export: a lighting program that opens the MVR finds a fixture
// type for each instrument, with its DMX mode, its beam, power and weight, and a body to draw. Rodeo's catalogue
// holds generic instruments, not any maker's, so the file is generic too: one mode, "Default", whose first channel
// is the dimmer and whose others are numbered controls (GDTF's Control1, Control2 ...), as many as the footprint;
// the body is built from GDTF's primitive models (a conventional's barrel, or a mover's base, yoke and head), sized
// by the kind of instrument. The description follows GDTF 1.2 (DIN SPEC 15800:2022-02) and its gdtf.xsd.
// gdtfFile zips the description; read.ts reads it back.

import { zipFiles } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** What a GDTF is written from: an instrument type as the drawing has it. */
export interface GdtfType {
  /** the type's name ("Spot Mover") */
  readonly name: string;
  /** Rodeo's catalogue key ("spotmover"), written as the ShortName so a Rodeo import finds the type again; "" for none */
  readonly key: string;
  /** the instrument's drawing kind: ellipsoidal, fresnel, par, wash, moving, or another (a conventional) */
  readonly glyph: string;
  /** DMX channels in its mode, 1 at least */
  readonly footprint: number;
  readonly watts: number;
  readonly weightKg: number;
  /** full angles, degrees */
  readonly beamDeg: number;
  readonly fieldDeg: number;
  readonly lumens: number;
  /** the DMX mode's name, "Default" when none (an MVR instrument keeps the GDTFMode its file named) */
  readonly mode?: string;
}

/** The maker GDTF files name: Rodeo's generic instruments. */
export const GDTF_MANUFACTURER = "Rodeo";

/** Length, width and height in metres of each kind's body; the beam leaves along -z, so a barrel's length is its height. */
const BODY: Record<string, readonly [number, number, number]> = {
  ellipsoidal: [0.3, 0.3, 0.7],
  fresnel: [0.32, 0.32, 0.36],
  par: [0.27, 0.27, 0.4],
  wash: [0.45, 0.3, 0.3],
};
/** a mover's parts, metres */
const MOVER = { base: [0.4, 0.32, 0.14], yoke: [0.36, 0.1, 0.34], head: [0.26, 0.26, 0.36] } as const;

/** a kind's body; a kind the table lacks is an ellipsoidal (own keys only, so "constructor" is none) */
function bodyOf(glyph: string): readonly [number, number, number] {
  return Object.hasOwn(BODY, glyph) ? BODY[glyph] : BODY.ellipsoidal;
}

/** A number as GDTF writes them: plain, to six places at most. */
function num(n: number): string {
  return Number.isFinite(n) ? String(Number(n.toFixed(6))) : "0";
}

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A geometry's Position: no turn, moved down by `z` metres (GDTF's rows, with the move in the fourth column). */
function down(z: number): string {
  return `{1,0,0,0}{0,1,0,0}{0,0,1,${num(-z)}}{0,0,0,1}`;
}

/** A UUID for a key, the same each time: FNV-1a in four seeds, as version 4 with the RFC 4122 variant. */
function uuidFor(key: string): string {
  let hex = "";
  for (let seed = 0; seed < 4; seed++) {
    let h = (0x811c9dc5 ^ seed) >>> 0;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    hex += h.toString(16).padStart(8, "0");
  }
  const v = `${hex.slice(0, 12)}4${hex.slice(13, 16)}${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17)}`;
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`.toUpperCase();
}

/** GDTF's beam kind for an instrument kind. */
function beamType(glyph: string): string {
  if (glyph === "ellipsoidal" || glyph === "moving") return "Spot";
  if (glyph === "fresnel") return "Fresnel";
  return "Wash";
}

/** GDTF's lamp kind, from the type's name: LED when it says so, a discharge lamp in a mover, else tungsten. */
function lampType(t: GdtfType): string {
  if (/\bled\b/i.test(t.name)) return "LED";
  return t.glyph === "moving" ? "Discharge" : "Tungsten";
}

/** The Model elements: a mover's base, yoke and head, else the body; and the lens the beam is drawn as. */
function modelsXml(t: GdtfType): { xml: string; beamZ: number; top: string; beamParent: string } {
  const model = (name: string, kind: string, [l, w, h]: readonly number[]): string =>
    `<Model Name="${name}" Length="${num(l)}" Width="${num(w)}" Height="${num(h)}" PrimitiveType="${kind}" File="" SVGOffsetX="0" SVGOffsetY="0" SVGSideOffsetX="0" SVGSideOffsetY="0" SVGFrontOffsetX="0" SVGFrontOffsetY="0"/>`;
  if (t.glyph === "moving") {
    const lens = MOVER.head[0] * 0.8;
    return {
      xml: [model("Base", "Base", MOVER.base), model("Yoke", "Yoke", MOVER.yoke), model("Head", "Head", MOVER.head), model("Beam", "Cylinder", [lens, lens, 0.01])].join(""),
      beamZ: MOVER.head[2] / 2,
      top: "Base",
      beamParent: "Head",
    };
  }
  const body = bodyOf(t.glyph);
  const lens = Math.min(body[0], body[1]) * 0.8;
  return { xml: [model("Body", "Conventional1_1", body), model("Beam", "Cylinder", [lens, lens, 0.01])].join(""), beamZ: body[2] / 2, top: "Body", beamParent: "Body" };
}

/** The Beam element: its angles, flux and power from the type, its lens at the bottom of the part that holds it. */
function beamXml(t: GdtfType, z: number): string {
  const field = Math.max(t.fieldDeg, t.beamDeg);
  return `<Beam Name="Beam" Model="Beam" Position="${down(z)}" LampType="${lampType(t)}" PowerConsumption="${num(t.watts)}" LuminousFlux="${num(t.lumens)}" ColorTemperature="${lampType(t) === "Tungsten" ? 3200 : 6000}" BeamAngle="${num(t.beamDeg)}" FieldAngle="${num(field)}" ThrowRatio="1" RectangleRatio="1.7777" BeamRadius="0.05" BeamType="${beamType(t.glyph)}" ColorRenderingIndex="100"/>`;
}

/** The Geometries element: a conventional's body holding its beam, or a mover's base, yoke axis and head axis. */
function geometriesXml(t: GdtfType, m: ReturnType<typeof modelsXml>): string {
  if (t.glyph === "moving") {
    const head = `<Axis Name="Head" Model="Head" Position="${down(MOVER.yoke[2] / 2 + MOVER.head[2] * 0.1)}">${beamXml(t, m.beamZ)}</Axis>`;
    const yoke = `<Axis Name="Yoke" Model="Yoke" Position="${down(MOVER.base[2] / 2 + MOVER.yoke[2] / 2)}">${head}</Axis>`;
    return `<Geometries><Geometry Name="Base" Model="Base" Position="${down(MOVER.base[2] / 2)}">${yoke}</Geometry></Geometries>`;
  }
  const body = bodyOf(t.glyph);
  return `<Geometries><Geometry Name="Body" Model="Body" Position="${down(body[2] / 2)}">${beamXml(t, m.beamZ)}</Geometry></Geometries>`;
}

/** One DMX channel of the mode: 8 bits at `offset`, its one logical channel and function over the whole range. */
function channelXml(offset: number, attribute: string, geometry: string, master: string): string {
  return [
    `<DMXChannel DMXBreak="1" Offset="${offset}" InitialFunction="${geometry}_${attribute}.${attribute}.${attribute}" Highlight="None" Geometry="${geometry}">`,
    `<LogicalChannel Attribute="${attribute}" Snap="No" Master="${master}" MibFade="0" DMXChangeTimeLimit="0">`,
    `<ChannelFunction Name="${attribute}" Attribute="${attribute}" OriginalAttribute="" DMXFrom="0/1" Default="0/1" PhysicalFrom="0" PhysicalTo="1" RealFade="0" RealAcceleration="0"/>`,
    "</LogicalChannel></DMXChannel>",
  ].join("");
}

/** The attribute each channel of the mode drives: the dimmer first, then Control1, Control2 ... */
function attributesOf(footprint: number): string[] {
  const n = Math.max(1, Math.floor(footprint));
  return Array.from({ length: n }, (_, i) => (i === 0 ? "Dimmer" : `Control${i}`));
}

/**
 * The description.xml of a GDTF for the type; `date` is the revision's, as GDTF writes dates (2026-12-06T12:00:00).
 * The module's op 2 writes it once op 3 has run on the page (`wasm.warm(3)`: the warm-up below, which compiles the same
 * writer) for a type of GDTF_XML_MIN_CHANNELS channels or more; else the TypeScript. Chromium, 2026-12-17, after the
 * writer went into one String (module against TypeScript, warm µs): warmed 1 channel 5.5 to 6.3 against 5.5 to 6.5,
 * 2 channels 6.3 to 7.9 against 6.9 to 7.1, 4 channels 6.1 to 8.4 against 6.9 to 7.5 (up to 12% behind), 16 channels
 * 11.2 against 11.7, 64 channels 25.5 against 34.0, 512 channels 133 against 217; first call warmed 0.0 against 0.1 ms;
 * unwarmed, the first call loses at every size (2.1 to 2.5 against 0.4 to 0.7 ms). Nothing in the editor calls it
 * (gdtfFile writes through op 3).
 */
export function gdtfXml(t: GdtfType, date: string): string {
  if (wasm.inUse() && wasm.warm(3) && Math.floor(t.footprint) >= GDTF_XML_MIN_CHANNELS) {
    const out = wasm.call(2, [gdtfPlan(t), date]);
    if (out !== NO_WASM) return out as string;
  }
  return gdtfXmlTs(t, date);
}

/** From this many DMX channels gdtfXml is the module's once it is warm (the figures on gdtfXml). */
export const GDTF_XML_MIN_CHANNELS = 64;

/** A type as gdtf.wasm writes it: its fields, and the key its uuid is made from (the TypeScript's JSON of the type). */
function gdtfPlan(t: GdtfType): Record<string, unknown> {
  return {
    name: t.name,
    key: t.key,
    glyph: t.glyph,
    footprint: t.footprint,
    watts: t.watts,
    weightKg: t.weightKg,
    beamDeg: t.beamDeg,
    fieldDeg: t.fieldDeg,
    lumens: t.lumens,
    mode: t.mode || "Default",
    uuidKey: `gdtf:${JSON.stringify(t)}`,
  };
}

/** gdtfXml in TypeScript: the reference the module is checked against, and what runs with no module in use. */
function gdtfXmlTs(t: GdtfType, date: string): string {
  const attributes = attributesOf(t.footprint);
  const controls = attributes.slice(1);
  const m = modelsXml(t);
  const top = m.top;
  const channels = attributes.map((a, i) => channelXml(i + 1, a, a === "Dimmer" ? "Beam" : top, a === "Dimmer" ? "Grand" : "None")).join("");
  const attributeDefs = [
    '<Attribute Name="Dimmer" Pretty="Dim" Feature="Dimmer.Dimmer" PhysicalUnit="LuminousIntensity"/>',
    ...controls.map((a, i) => `<Attribute Name="${a}" Pretty="Ctrl${i + 1}" Feature="Control.Control" PhysicalUnit="None"/>`),
  ].join("");
  const features = ['<FeatureGroup Name="Dimmer" Pretty="Dimmer"><Feature Name="Dimmer"/></FeatureGroup>', controls.length ? '<FeatureGroup Name="Control" Pretty="Control"><Feature Name="Control"/></FeatureGroup>' : ""].join("");
  const description = `A generic ${t.name} from Rodeo's catalogue: typical figures, not a maker's data. Its mode's first channel is the dimmer; the others are numbered controls.`;
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    '<GDTF DataVersion="1.2">',
    `<FixtureType Name="${esc(plainName(t.name))}" ShortName="${esc(plainName(t.key || t.name))}" LongName="${esc(t.name)}" Manufacturer="${GDTF_MANUFACTURER}" Description="${esc(description)}" FixtureTypeID="${uuidFor(`gdtf:${JSON.stringify(t)}`)}" Thumbnail="" ThumbnailOffsetX="0" ThumbnailOffsetY="0" RefFT="" CanHaveChildren="Yes">`,
    `<AttributeDefinitions><ActivationGroups/><FeatureGroups>${features}</FeatureGroups><Attributes>${attributeDefs}</Attributes></AttributeDefinitions>`,
    "<Wheels/>",
    `<PhysicalDescriptions><Emitters/><Filters/><ColorSpace Mode="sRGB"/><AdditionalColorSpaces/><Gamuts/><DMXProfiles/><CRIs/><Connectors/><Properties><OperatingTemperature Low="0" High="40"/><Weight Value="${num(t.weightKg)}"/><LegHeight Value="0"/></Properties></PhysicalDescriptions>`,
    `<Models>${m.xml}</Models>`,
    geometriesXml(t, m),
    `<DMXModes><DMXMode Name="${esc(t.mode || "Default")}" Description="${Math.max(1, Math.floor(t.footprint))} channels" Geometry="${top}"><DMXChannels>${channels}</DMXChannels><Relations/><FTMacros/></DMXMode></DMXModes>`,
    `<Revisions><Revision Text="Written by Rodeo" Date="${esc(date)}" UserID="0" ModifiedBy="Rodeo"/></Revisions>`,
    "<FTPresets/><Protocols/>",
    "</FixtureType>",
    "</GDTF>",
    "",
  ].join("\n");
}

/**
 * gdtfFile is the module's whenever it is in use (op 3), warm or not, at every size: since the writer went into one
 * String (2026-12-17) it wins in Chromium cold and warm. Module against TypeScript, first call on a fresh page with the
 * module instantiated and nothing run, ms: 1 channel 1.3 against 2.4, 4 channels 1.2 against 2.5, 16 channels 1.2
 * against 2.4, 64 channels 1.4 against 2.8, 512 channels 3.5 against 5.7; warmed first call 0.1 to 0.2 against 0.2 to
 * 0.4 (512 channels 1.6 against 3.8); warm µs 1 channel 48 to 51 against 52 to 58, 4 channels 57 to 68 against 65 to
 * 68, 512 channels 1,333 to 1,500 against 1,733 to 1,817. (Before, 2026-12-15, its first call lost below 64 channels,
 * and it was gated there.)
 */

// the module's warm-up (format's WasmSlot.warmWith): a made-up type's file, its plan and the op run here (warmHere), so
// the module's code for op 3 is compiled before a user's export waits on it, and op 0 (parseGdtf, the reader) runs on the
// file just written, so its code is compiled before a user's import waits on it (index.ts's parseGdtf routes once warm)
const WARM_TYPE: GdtfType = { name: "Warm", key: "", glyph: "par", footprint: 1, watts: 100, weightKg: 1, beamDeg: 20, fieldDeg: 30, lumens: 1000 };
/** The made-up file the reader's warm-up reads: WARM_TYPE's description in a zip (the TypeScript writes it). */
function warmFile(): Uint8Array {
  return zipFiles([["description.xml", new TextEncoder().encode(gdtfXmlTs(WARM_TYPE, "2026-12-15T12:00:00"))]]);
}
wasm.warmWith(
  () => [
    [3, [gdtfPlan(WARM_TYPE), "2026-12-15T12:00:00", 0, 0]],
    [0, [warmFile()]],
  ],
  () => {
    gdtfFile(WARM_TYPE, "2026-12-15T12:00:00");
    wasm.call(3, [gdtfPlan(WARM_TYPE), "2026-12-15T12:00:00", 0, 0]);
    wasm.call(0, [warmFile()]);
  },
);

/** A .gdtf file for the type: a zip holding its description.xml (the module's when it is in use, see above). */
export function gdtfFile(t: GdtfType, date: string): Uint8Array {
  if (wasm.inUse()) {
    // the zip's dates are the clock's, as zipFiles takes them
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const zipDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const out = wasm.call(3, [gdtfPlan(t), date, time, zipDate]);
    if (out !== NO_WASM) return out as Uint8Array;
  }
  return zipFiles([["description.xml", new TextEncoder().encode(gdtfXmlTs(t, date))]]);
}

/** A GDTF date for a moment: its UTC time to the second, as 2026-12-06T12:00:00. */
export function gdtfDate(at: Date): string {
  // gdtf.wasm's op 4 takes the moment in milliseconds and gives the same text; a moment it does not carry (or no module)
  // gives NO_WASM, and the TypeScript below (which throws toISOString's RangeError for an invalid Date) answers.
  const out = wasm.call(4, [at.getTime()]);
  return out === NO_WASM ? gdtfDateTs(at) : (out as string);
}

/** gdtfDate in TypeScript (toISOString sliced to nineteen characters): the fallback, and the check's reference. */
export function gdtfDateTs(at: Date): string {
  return at.toISOString().slice(0, 19);
}

/**
 * A name in the characters GDTF's Name type allows (letters, digits, spaces and a few marks; no "°" or dashes
 * other than "-"): "Profile 19°" is "Profile 19deg", "Zoom Profile 25–50°" "Zoom Profile 25-50deg".
 */
export function plainName(name: string): string {
  // gdtf.wasm op 5, routed (a name is a call of a few hundred ns in the module, against a few regexes in TypeScript, once per fixture)
  const out = wasm.call(5, [name]);
  return out === NO_WASM ? plainNameTs(name) : (out as string);
}

export function plainNameTs(name: string): string {
  return (
    name
      .replace(/°/g, "deg")
      .replace(/[–—]/g, "-")
      .replace(/[^A-Za-z0-9 ._()+-]/g, "")
      .replace(/\s+/g, " ")
      .trim() || "Instrument"
  );
}

/** The file name a type's GDTF goes by: maker@name, in characters a zip and any system keep. */
export function gdtfFileName(name: string): string {
  return `${GDTF_MANUFACTURER}@${plainName(name)}.gdtf`;
}
