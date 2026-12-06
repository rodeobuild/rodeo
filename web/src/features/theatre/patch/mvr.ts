// MVR, the scene exchange file lighting software trades: GeneralSceneDescription.xml, whose instruments sit in
// layers by position, each with its hanging point (x, y in mm; z the lens height), unit and absolute DMX address.
// mvrXml writes it, parseMvr reads it back, and instrumentTypeOf picks a catalogue type from a fixture's GDTF
// name. Pure: the zip is made and read by the caller, so this runs without the browser. The GDTF files an archive
// holds are read (gdtf.ts) for each instrument's mode and footprint, not for their 3D models. Left out: trusses and
// other scene objects, the meshes, and any colour finer than the gel's approximate one.

import { DEFAULT_TYPE, type Fixture } from "../fixture.ts";
import { colorOf } from "../gels.ts";
import type { StageFrame } from "../stage.ts";
import { parseGdtf, parseXml, unescapeXml, type GdtfFixture, type GdtfMode, type XmlElement } from "../../../import/gdtf.ts";
import { absoluteOf, inOrder, isPatched } from "./patch.ts";

export { unescapeXml };

/** An instrument as an MVR file gives it back: its name, hanging point, unit, GDTF name, absolute address (0 unpatched) and layer. */
export interface MvrFixture {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly unit: string;
  readonly spec: string;
  readonly address: number;
  readonly layer: string;
  /** the rotation of the Matrix's first three groups, nine numbers as the file writes them (identity when none) */
  readonly rotation: readonly number[];
  /** the GDTFMode the file names ("" when it names none) */
  readonly mode: string;
  /** the Addresses of breaks 1 and up as the file gives them, absolute, with the break number */
  readonly breaks: readonly { readonly break: number; readonly address: number }[];
}

/** The catalogue type a GDTF name points at, by the first keyword it holds (else the default profile). */
const KINDS: readonly (readonly [RegExp, string])[] = [
  [/\bfollowspot/i, "followspot"],
  [/\bmoving/i, "spotmover"],
  [/\bspot/i, "spotmover"],
  [/\bwash/i, "washmover"],
  [/\bbeam/i, "beammover"],
  [/\bpar/i, "parnsp"],
  [/\bfresnel/i, "fresnel1k"],
  [/\bprofile/i, DEFAULT_TYPE],
];

/** The catalogue type key for a GDTF name such as "Robe Spot 250.gdtf". */
export function instrumentTypeOf(spec: string): string {
  return KINDS.find(([word]) => word.test(spec))?.[1] ?? DEFAULT_TYPE;
}

/** A UUID as MVR writes them, upper case in 8-4-4-4-12, the same for the same key every time. */
export function uuidOf(key: string): string {
  let hex = "";
  for (let seed = 0; seed < 4; seed++) hex += hash32(key, seed).toString(16).padStart(8, "0");
  // version 4 and the RFC 4122 variant, so readers see a well-formed UUID
  const v = `${hex.slice(0, 12)}4${hex.slice(13, 16)}${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17)}`;
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`.toUpperCase();
}

/** FNV-1a over the text, from a seed, as 32 bits. */
function hash32(text: string, seed: number): number {
  let h = (0x811c9dc5 ^ Math.imul(seed + 1, 0x9e3779b1)) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Text for an XML attribute or element, with its characters escaped. */
function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** A number as MVR writes it: at most `digits` decimals, no exponent, no minus zero. */
function num(v: number, digits = 3): string {
  const r = Number(v.toFixed(digits));
  return String(r === 0 ? 0 : r);
}

/** A colour as CIE xyY, x and y as chromaticities and Y in percent: white (D65) when the gel leaves it so. */
export function colourOf(field: string): string {
  const { r, g, b } = colorOf(field);
  const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const R = lin(r);
  const G = lin(g);
  const B = lin(b);
  const X = 0.4124 * R + 0.3576 * G + 0.1805 * B;
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const Z = 0.0193 * R + 0.1192 * G + 0.9505 * B;
  const sum = X + Y + Z;
  const [x, y] = sum > 0 ? [X / sum, Y / sum] : [0.3127, 0.329];
  return `{${num(x, 4)},${num(y, 4)},${num(Y * 100)}}`;
}

/** One instrument as a Fixture element. Unpatched ones carry no Addresses. */
function fixtureXml(f: Fixture): string {
  const unit = f.unit.trim();
  const unitNumber = /^\d+$/.test(unit) ? Number(unit) : 0;
  const addresses = isPatched(f) ? `<Addresses><Address break="0">${absoluteOf(f.universe, f.address)}</Address></Addresses>` : "";
  const matrix = `{1,0,0}{0,1,0}{0,0,1}{${num(f.at.x)},${num(f.at.y)},${num(f.heightMm)}}`;
  return [
    `<Fixture name="${esc(f.label || "Instrument")}" uuid="${uuidOf(f.id)}">`,
    `<Matrix>${matrix}</Matrix>`,
    `<GDTFSpec>${esc(`${f.label || "Generic"}.gdtf`)}</GDTFSpec>`,
    "<GDTFMode>Default</GDTFMode>",
    `<FixtureID>${esc(unit)}</FixtureID>`,
    `<UnitNumber>${unitNumber}</UnitNumber>`,
    "<FixtureTypeId>0</FixtureTypeId>",
    "<CustomId>0</CustomId>",
    `<Color>${colourOf(f.color)}</Color>`,
    `${addresses}</Fixture>`,
  ].join("");
}

/**
 * The GeneralSceneDescription.xml of an MVR file: one layer per position, each instrument with its hanging point
 * (x and y as the drawing has them, z its lens height, mm) and address; instruments in stage order within a layer.
 * The drawing's name goes in the user data.
 */
export function mvrXml(list: readonly Fixture[], frame: StageFrame, drawingName: string): string {
  const layers = new Map<string, Fixture[]>();
  for (const f of inOrder(list, "position", frame)) {
    const items = layers.get(f.position) ?? [];
    items.push(f);
    layers.set(f.position, items);
  }
  const layerXml = [...layers].map(
    ([name, items]) => `<Layer name="${esc(name)}" uuid="${uuidOf(`layer:${name}`)}"><ChildList>\n${items.map(fixtureXml).join("\n")}\n</ChildList></Layer>`,
  );
  const user = drawingName.trim() ? `<UserData><Data provider="Rodeo" ver="1"><Drawing name="${esc(drawingName.trim())}"/></Data></UserData>` : "<UserData/>";
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    `<GeneralSceneDescription verMajor="1" verMinor="5" provider="Rodeo" providerVersion="1">${user}<Scene><AUXData/><Layers>`,
    ...layerXml,
    "</Layers></Scene></GeneralSceneDescription>",
    "",
  ].join("\n");
}

/** One Fixture element as an MVR fixture: the origin is the last group of its matrix; its unit is FixtureID, else UnitNumber. */
function fixtureOf(el: XmlElement, layer: string): MvrFixture {
  const child = (name: string): XmlElement | undefined => el.children.find((c) => c.name === name);
  const text = (name: string): string => (child(name)?.text ?? "").trim();
  const groups = [...(child("Matrix")?.text ?? "").matchAll(/\{([^}]*)\}/g)].map((g) => g[1].split(",").map((v) => Number(v) || 0));
  const origin = groups[3] ?? [];
  const rotation = groups.length >= 3 && groups.slice(0, 3).every((g) => g.length === 3) ? groups.slice(0, 3).flat() : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const addresses = (child("Addresses")?.children ?? []).filter((c) => c.name === "Address");
  const first = addresses.find((c) => (c.attrs.break ?? "0") === "0") ?? addresses[0];
  const number = Number(text("UnitNumber")) || 0;
  return {
    name: el.attrs.name ?? "",
    x: origin[0] ?? 0,
    y: origin[1] ?? 0,
    z: origin[2] ?? 0,
    unit: text("FixtureID") || (number > 0 ? String(number) : ""),
    spec: text("GDTFSpec"),
    address: Number(first?.text.trim()) || 0,
    layer,
    rotation,
    mode: text("GDTFMode"),
    breaks: addresses
      .filter((c) => Number(c.attrs.break ?? "0") > 0)
      .map((c) => ({ break: Number(c.attrs.break), address: Number(c.text.trim()) || 0 })),
  };
}

/** The instruments of an MVR file's scene, in the order the file lists them, each with its layer's name. */
export function parseMvr(xml: string): MvrFixture[] {
  const out: MvrFixture[] = [];
  const walk = (el: XmlElement, layer: string): void => {
    for (const child of el.children) {
      if (child.name === "Layer") walk(child, child.attrs.name ?? "");
      else {
        if (child.name === "Fixture") out.push(fixtureOf(child, layer));
        walk(child, layer);
      }
    }
  };
  walk(parseXml(xml), "");
  return out;
}

/** The GDTF files an MVR archive holds, by their file name in lower case; a file that won't read is said, not kept. */
export function gdtfsOf(files: ReadonlyMap<string, () => Uint8Array>): { gdtfs: Map<string, GdtfFixture>; warnings: string[] } {
  const gdtfs = new Map<string, GdtfFixture>();
  const warnings: string[] = [];
  for (const [path, read] of files) {
    if (path.endsWith("/") || !/\.gdtf$/i.test(path)) continue;
    const name = (path.split(/[\\/]/).pop() ?? path).toLowerCase();
    try {
      gdtfs.set(name, parseGdtf(read()));
    } catch (err) {
      warnings.push(`${path} is not a readable GDTF file (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  return { gdtfs, warnings };
}

/**
 * The GDTF an instrument names, read from the archive's files by its GDTFSpec's file name (in any case). Some files write
 * the GDTFSpec without its ".gdtf" extension (the open-stage scene-objects sample), so that name is tried too.
 */
export function gdtfOf(spec: string, gdtfs: ReadonlyMap<string, GdtfFixture>): GdtfFixture | undefined {
  const name = (spec.split(/[\\/]/).pop() ?? spec).trim().toLowerCase();
  return gdtfs.get(name) ?? (name.endsWith(".gdtf") ? undefined : gdtfs.get(`${name}.gdtf`));
}

/**
 * What an instrument's GDTF says about its mode: the mode the file names (or the first one when it names none), with its
 * footprint and breaks. Undefined when the GDTF has no such mode.
 */
export function modeOf(fixture: MvrFixture, gdtf: GdtfFixture): GdtfMode | undefined {
  if (fixture.mode === "") return gdtf.modes[0];
  return gdtf.modes.find((m) => m.name === fixture.mode);
}

/**
 * Warnings for an instrument against its GDTF: a mode the GDTF doesn't have, and DMX breaks the mode uses that the file
 * gives no Address for. An MVR Address with break n is taken as DMX break n + 1 of the GDTF mode (break 0 is the first):
 * the public files write an Address for breaks 0 to 3 whether or not they are used, so a mode on DMX breaks 1 to 4 is
 * never flagged by them, and the mapping is not yet shown against a file that uses a mode on a later break.
 */
export function mvrWarnings(fixture: MvrFixture, gdtf: GdtfFixture): string[] {
  const out: string[] = [];
  const mode = modeOf(fixture, gdtf);
  if (!mode) {
    out.push(`${fixture.name}: its GDTF has no mode named ${fixture.mode}`);
    return out;
  }
  const given = new Set([0, ...fixture.breaks.map((b) => b.break)]);
  const missing = mode.breaks.filter((b) => !given.has(b - 1));
  if (missing.length > 0) out.push(`${fixture.name}: mode ${mode.name} uses DMX break ${missing.join(", ")}, which the file gives no Address for`);
  return out;
}
