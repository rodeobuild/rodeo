// MVR, the scene exchange file lighting software trades: GeneralSceneDescription.xml, whose instruments sit in
// layers by position, each with its hanging point (x, y in mm; z the lens height), unit and absolute DMX address.
// mvrXml writes it, mvrMembers adds a GDTF file for each instrument type (@rodeo.build/gdtf) so every GDTFSpec names a
// file in the archive, parseMvr reads the scene back, and typeKeyOf picks a catalogue type for a fixture: the one a
// Rodeo GDTF names, else by the keywords of its GDTF name (instrumentTypeOf). Pure: the zip is made and read by the
// caller, so this runs without the browser. The GDTF files an archive holds are read (gdtf.ts) for each
// instrument's mode, footprint, power, weight and beam. Left out: trusses and other scene objects, the meshes, and
// any colour finer than the gel's approximate one.

import { DEFAULT_TYPE, fixtureType, type Fixture } from "@rodeo.build/stage/fixture";
import { colorOf } from "@rodeo.build/stage/gels";
import { uuidHashes } from "@rodeo.build/stage/mvrHash";
import type { StageFrame } from "@rodeo.build/stage/stageFrame";
import type { FocusPoint } from "@rodeo.build/stage/fixture";
import type { MvrObject, Placement } from "@rodeo.build/mvr";
import { parseGdtf, parseXml, unescapeXml, type GdtfFixture, type GdtfMode, type XmlElement } from "@rodeo.build/gdtf";
import { GDTF_MANUFACTURER, gdtfFile, gdtfFileName, type GdtfType } from "@rodeo.build/gdtf";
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
  /** the FixtureTypeId and CustomId the file gives (0 when none) */
  readonly fixtureTypeId: number;
  readonly customId: number;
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

/**
 * The catalogue type an MVR fixture becomes: the key a Rodeo GDTF carries as its ShortName (so Rodeo's own exports
 * come back as the types they went out as), else the type its GDTF name's keywords point at.
 */
export function typeKeyOf(spec: string, gdtf: GdtfFixture | undefined): string {
  if (gdtf && gdtf.manufacturer === GDTF_MANUFACTURER && fixtureType(gdtf.shortName)) return gdtf.shortName;
  return instrumentTypeOf(spec);
}

/** The GDTF type an instrument is written as: its type's name and key, its drawing kind and its figures. */
function gdtfTypeOf(f: Fixture): GdtfType {
  return {
    name: f.label || "Instrument",
    key: f.native && fixtureType(f.type) ? f.type : "",
    glyph: f.glyph,
    footprint: Math.max(1, Math.round(f.footprint) || 1),
    watts: f.watts,
    weightKg: f.weightKg,
    beamDeg: f.beamDeg,
    fieldDeg: f.fieldDeg,
    lumens: f.lumens,
    // a mode the drawing knows is the one its file names; Default (left out of the type) is the one Rodeo writes
    ...(f.mode && f.mode !== "Default" ? { mode: f.mode } : {}),
  };
}

/**
 * The GDTF file each instrument names, and the type each file is written from: one file per distinct type (its
 * name, key, kind and figures), named Rodeo@<name>.gdtf. When two types would share a file name (the same name with
 * other figures, or names that differ only in the characters GDTF leaves out) the later one's name gets " 2", " 3",
 * in its file name and its FixtureType's, so other programs see two types.
 */
export function gdtfTypesOf(list: readonly Fixture[]): { specs: Map<string, string>; types: Map<string, GdtfType> } {
  const specs = new Map<string, string>();
  const types = new Map<string, GdtfType>();
  const byKey = new Map<string, string>();
  const taken = new Set<string>();
  for (const f of list) {
    const t = gdtfTypeOf(f);
    const key = JSON.stringify(t);
    let file = byKey.get(key);
    if (file === undefined) {
      let name = t.name;
      for (let n = 2; taken.has(gdtfFileName(name).toLowerCase()); n++) name = `${t.name} ${n}`;
      file = gdtfFileName(name);
      taken.add(file.toLowerCase());
      byKey.set(key, file);
      types.set(file, { ...t, name });
    }
    specs.set(f.id, file);
  }
  return { specs, types };
}

/** A UUID as MVR writes them, upper case in 8-4-4-4-12, the same for the same key every time. */
export function uuidOf(key: string): string {
  const hex = uuidHashes(key)
    .map((h) => h.toString(16).padStart(8, "0"))
    .join("");
  // version 4 and the RFC 4122 variant, so readers see a well-formed UUID
  const v = `${hex.slice(0, 12)}4${hex.slice(13, 16)}${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17)}`;
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`.toUpperCase();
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

/** A colour as MVR's ColorCIE, "x,y,Y" (no braces): x and y as chromaticities, Y in percent; white (D65) when the gel leaves it so. */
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
  return `${num(x, 4)},${num(y, 4)},${num(Y * 100)}`;
}

/** One instrument as a Fixture element, naming the GDTF file `spec` and its mode, and its class (by the uuid of its Class in AUXData, if any). Unpatched ones carry no Addresses. */
function fixtureXml(f: Fixture, spec: string, classing: string | undefined): string {
  const unit = f.unit.trim();
  const unitNumber = /^\d+$/.test(unit) ? Number(unit) : 0;
  // break 0 is the instrument's address; the breaks 1 and up it came in with are written again as they were
  const later = (f.breaks ?? []).map((b) => `<Address break="${b.break}">${b.address}</Address>`).join("");
  const addresses = isPatched(f) ? `<Addresses><Address break="0">${absoluteOf(f.universe, f.address)}</Address>${later}</Addresses>` : "";
  const matrix = `{1,0,0}{0,1,0}{0,0,1}{${num(f.at.x)},${num(f.at.y)},${num(f.heightMm)}}`;
  return [
    `<Fixture name="${esc(f.label || "Instrument")}" uuid="${uuidOf(f.id)}">`,
    `<Matrix>${matrix}</Matrix>`,
    `<GDTFSpec>${esc(spec)}</GDTFSpec>`,
    `<GDTFMode>${esc(f.mode || "Default")}</GDTFMode>`,
    ...(classing ? [`<Classing>${classing}</Classing>`] : []),
    `<FixtureID>${esc(unit)}</FixtureID>`,
    `<UnitNumber>${unitNumber}</UnitNumber>`,
    `<FixtureTypeId>${f.fixtureTypeId ?? 0}</FixtureTypeId>`,
    `<CustomId>${f.customId ?? 0}</CustomId>`,
    `<Color>${colourOf(f.color)}</Color>`,
    `${addresses}</Fixture>`,
  ].join("");
}

/** The scene's AUXData: a Class (name and uuid) for each class an instrument is on; empty when none is. */
function auxOf(classes: ReadonlyMap<string, string>): string {
  if (classes.size === 0) return "<AUXData/>";
  return `<AUXData>${[...classes].map(([name, uuid]) => `<Class name="${esc(name)}" uuid="${uuid}"/>`).join("")}</AUXData>`;
}

/**
 * The GeneralSceneDescription.xml of an MVR file: one layer per position, each instrument with its hanging point
 * (x and y as the drawing has them, z its lens height, mm) and address; instruments in stage order within a layer.
 * Each names its type's GDTF file (gdtfTypesOf). `classNames` (by class index) gives each instrument's Vectorworks class:
 * the classes the instruments use are listed in AUXData, and each instrument's Classing is its class's uuid (the None
 * class is not written). A named drawing gets Rodeo's (empty) user data block.
 */
export function mvrXml(list: readonly Fixture[], frame: StageFrame, drawingName: string, classNames: ReadonlyMap<number, string> = new Map()): string {
  const { specs } = gdtfTypesOf(list);
  const classOf = (f: Fixture): string | undefined => {
    const name = classNames.get(f.classIndex);
    return name && name !== "None" ? uuidOf(`class:${name}`) : undefined;
  };
  const used = new Map<string, string>();
  for (const f of list) {
    const name = classNames.get(f.classIndex);
    const uuid = classOf(f);
    if (name && uuid) used.set(name, uuid);
  }
  const layers = new Map<string, Fixture[]>();
  for (const f of inOrder(list, "position", frame)) {
    const items = layers.get(f.position) ?? [];
    items.push(f);
    layers.set(f.position, items);
  }
  const layerXml = [...layers].map(
    ([name, items]) => `<Layer name="${esc(name)}" uuid="${uuidOf(`layer:${name}`)}"><ChildList>\n${items.map((f) => fixtureXml(f, specs.get(f.id) ?? gdtfFileName(f.label), classOf(f))).join("\n")}\n</ChildList></Layer>`,
  );
  // MVR's schema gives Data no content, only its provider and version (as Vectorworks writes it), so the block names Rodeo
  const user = drawingName.trim() ? '<UserData><Data provider="Rodeo" ver="1"/></UserData>' : "<UserData/>";
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    `<GeneralSceneDescription verMajor="1" verMinor="5" provider="Rodeo" providerVersion="1">${user}<Scene>${auxOf(used)}<Layers>`,
    ...layerXml,
    "</Layers></Scene></GeneralSceneDescription>",
    "",
  ].join("\n");
}

/**
 * The members of an MVR file: GeneralSceneDescription.xml first, then the GDTF file of each instrument type, at the
 * archive's root where the scene's GDTFSpec names it. `date` is the GDTFs' CreationDate (gdtfDate).
 */
export function mvrMembers(list: readonly Fixture[], frame: StageFrame, drawingName: string, date: string, classNames?: ReadonlyMap<number, string>): [string, Uint8Array][] {
  const scene: [string, Uint8Array] = ["GeneralSceneDescription.xml", new TextEncoder().encode(mvrXml(list, frame, drawingName, classNames))];
  return [scene, ...[...gdtfTypesOf(list).types].map(([file, t]): [string, Uint8Array] => [file, gdtfFile(t, date)])];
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
    fixtureTypeId: Number(text("FixtureTypeId")) || 0,
    customId: Number(text("CustomId")) || 0,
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

/** The longest a beam reaches to a focus, in millimetres (60 m): past it the fixture is not focused on the floor. */
const FOCUS_REACH_MM = 60000;

/**
 * Where an instrument's beam points, as Rodeo's aim and focus take it. A fixture's beam leaves along its local -Z (a
 * fixture with the identity Matrix hangs pointing down): its direction is the image of -Z. Its plan direction is the
 * aim (degrees anticlockwise from +x); where it meets the floor (z = 0), within 60 m, is its focus. A beam that points
 * straight down has no plan direction, so no aim, and one that points up or flat has no floor to meet, so no focus.
 */
export function aimOf(p: Placement): { aimDeg?: number; focus?: FocusPoint } {
  const origin = p.origin;
  const d = [-p.axes[2][0], -p.axes[2][1], -p.axes[2][2]] as const;
  const plan = Math.hypot(d[0], d[1]);
  const out: { aimDeg?: number; focus?: FocusPoint } = {};
  // + 0 turns a minus zero into zero
  if (plan > 1e-6) out.aimDeg = (Math.atan2(d[1], d[0]) * 180) / Math.PI + 0;
  if (d[2] < -1e-6 && origin[2] > 0) {
    const t = -origin[2] / d[2];
    if (t <= FOCUS_REACH_MM) out.focus = { x: origin[0] + t * d[0], y: origin[1] + t * d[1], z: 0 };
  }
  return out;
}

/** An MVR scene object's fixture as the editor's MvrFixture: its place, unit, GDTF spec and mode, address and breaks. */
export function mvrFixtureOf(o: MvrObject, layer: string): MvrFixture {
  const f = o.fixture;
  const [x, y, z] = o.placement.origin;
  return {
    name: o.name,
    x,
    y,
    z,
    unit: f?.unit ?? "",
    spec: f?.spec ?? "",
    address: f?.address ?? 0,
    layer,
    rotation: o.placement.axes.flat(),
    mode: f?.mode ?? "",
    breaks: f?.breaks ?? [],
    fixtureTypeId: f?.fixtureTypeId ?? 0,
    customId: f?.customId ?? 0,
  };
}
