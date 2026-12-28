// The 3D model as IFC (STEP text), for BIM tools such as ArchiCAD, Revit, Solibri, BIMcollab
// or another Vectorworks. Each design layer becomes a storey of one site and building, placed at
// the layer's elevation (its Elevation attribute too); each object an element of the class its
// plug-in name suggests (a wall, slab, roof, door, window, stair, column, beam or railing) or a
// building element proxy, named as the object or its plug-in. Its geometry is the triangles the 3D
// view shows, as tessellated face sets coloured as there, in the drawing's millimetres, z up, from
// its storey's placement. Its records go with it as property sets, named as the record (a plug-in's
// parameters as the plug-in): one single value per named field, text as IfcLabel, yes or no as
// IfcBoolean, any number as IfcReal, units left out. Materials and openings are not carried over.
// A piece that shows a picture (a PNG or JPEG texture of the drawing, with its (u, v) on each face) is
// written as a triangulated face set with an IfcIndexedTriangleTextureMap over it and its picture as an
// IfcBlobTexture in its surface style with textures; IFC4 and IFC4X3 only, as IFC2X3 has no texture map.
// A Space object is an IfcSpace, aggregated under its storey (a spatial element, not contained in it):
// its body is its 3D volume when that is shown, else a prism of its boundary from its floor up by its
// height; its Pset_SpaceCommon, Qto_SpaceBaseQuantities (m², m³, mm) and Pset_SpaceCoveringRequirements
// are written from its parameters, besides its records as property sets. An element an IFC file brought in as
// an IfcSpace is one too, with its body and the attributes it kept (keptSpaceElement).
//
// Three versions can be written: IFC4 (the default), IFC4X3_ADD2 and IFC2X3. The differences are
// the ones each schema makes. IFC2X3 has no triangulated face set, so each mesh is a face-based
// surface model of poly-loop faces; it needs an owner history on every rooted entity (made here
// for Rodeo); it styles a face through a presentation style assignment and a surface style
// rendering; its IfcSpace gives an interior-or-exterior value where IFC4 gives a space type; its
// quantities have no formula; and its wall, column, beam and curtain wall have no predefined type.
// IFC4X3 drops the presentation style assignment (the surface style goes on the item directly) and
// gives its point lists a tag list. Each version's entities and attributes were checked against that
// schema's EXPRESS definitions with ifcopenshell's schema API.

import { stepString } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import earcut from "earcut";
import type {
  BuildLayer,
  LayerInfo,
  Mesh3D,
  ObjectInfo,
  ObjectRecord,
  Pt,
  RecordField,
  RecordValue,
  ResourceInfo,
  Shape,
  SlabInfo,
  StoryInfo,
  VwxDocument,
  WallInfo,
} from "@rodeo.build/vwx/types";
import { PartsWriter } from "@rodeo.build/codecs";
import { F, measured, nameOf, netBoundaryOf, type Space, spacesOnLayer } from "@rodeo.build/vwx/space";
import { prismFaces, volumeSpan } from "@rodeo.build/vwx/spaceVolume";
import { GRID_LINE_LABEL, GRID_LINE_RECORD } from "./gridLine.ts";
import { type Point, polygonFaces } from "./ifcPolygons.ts";
import { measureTriangles } from "./ifcQuantities.ts";
import { predefinedSlotOf, SPACE_TYPES, shapeTypeOf } from "./ifcPredefined.ts";

/** The IFC versions exportIfc writes, oldest first. */
export const IFC_VERSIONS = ["2x3", "4", "4x3"] as const;
export type IfcVersion = (typeof IFC_VERSIONS)[number];
/** The version written when none is asked for. */
export const IFC_DEFAULT: IfcVersion = "4";

/** The format of a picture's bytes as IFC names it (an IfcBlobTexture's RasterFormat), or null for any other image. */
export function pictureFormat(bytes: Uint8Array): "PNG" | "JPEG" | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "PNG";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "JPEG";
  return null;
}

/** The FILE_SCHEMA name of each version. */
const SCHEMA_NAME: Record<IfcVersion, string> = { "2x3": "IFC2X3", "4": "IFC4", "4x3": "IFC4X3_ADD2" };

/** IFC's own base 64 digits for a compressed GlobalId. */
const B64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/** A 22-character IFC GlobalId from a UUID's 32 hex digits (random when it has none). */
export function ifcGuid(uuid?: string): string {
  const hex = (uuid ?? "").replace(/[^0-9a-f]/gi, "");
  if (hex.length === 32) return guidOfHex(hex);
  return ifcGuidWith(undefined, crypto.getRandomValues(new Uint8Array(16)));
}

/** ifcGuid with its random bytes given (16, drawn by the caller, used when the UUID has no 32 hex digits): the same GlobalId for the same input, so the Rust writer can be checked against this. */
export function ifcGuidWith(uuid: string | undefined, bytes: Uint8Array): string {
  const g = wasm.call(101, [uuid, bytes]);
  return g === NO_WASM ? ifcGuidWithTs(uuid, bytes) : (g as string);
}

/** ifcGuidWith in TypeScript (the reference the module is checked against). */
export function ifcGuidWithTs(uuid: string | undefined, bytes: Uint8Array): string {
  const hex = (uuid ?? "").replace(/[^0-9a-f]/gi, "");
  return guidOfHex(hex.length === 32 ? hex : [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(""));
}

/** The 22-character GlobalId of 32 hex digits. */
function guidOfHex(hex: string): string {
  // the first 2 bits make one digit, then each 6 bits another
  let n = BigInt(`0x${hex}`);
  let out = "";
  for (let i = 0; i < 22; i++) {
    out = B64[Number(n & 63n)] + out;
    n >>= 6n;
  }
  return out;
}

/** A key for a build-up's component layers: each one's name, start and thickness, so two builds that differ never share a type. */
export function layersKey(layers: readonly BuildLayer[]): string {
  return layers.map((l) => `${l.name}:${l.start}:${l.thickness}`).join(",");
}

/** A slab's top, in its placement (drawing units above the storey's elevation), when its meshes are flat: their z runs
 * over exactly its thickness. Null otherwise (a sloped roof face, say), so its layers are not placed. */
export function flatTopOf(pieces: readonly Pick<Mesh3D, "triangles">[], thickness: number, elevation: number): number | null {
  let low = Infinity;
  let high = -Infinity;
  for (const m of pieces) {
    for (let i = 2; i < m.triangles.length; i += 3) {
      const z = m.triangles[i];
      if (z < low) low = z;
      if (z > high) high = z;
    }
  }
  return Number.isFinite(low) && Math.abs(high - low - thickness) < 0.01 ? high - elevation : null;
}

/** A component of a unit direction (a cosine or sine) to 12 places, so a direction turned far from its origin stays exact. */
export function unitReal(v: number): string {
  const r = Math.round(v * 1e12) / 1e12;
  if (r === 0) return "0.";
  const s = String(r);
  if (s.includes("e")) return s.includes(".") ? s.replace("e", "E") : s.replace("e", ".E");
  return s.includes(".") ? s : `${s}.`;
}

/** A STEP real: always with a point, to a ten-thousandth (1.E+21 for an exponent). With `number`, the value itself, rounded the same way. */
export function real(v: number): string;
export function real(v: number, number: true): number;
export function real(v: number, number?: true): string | number {
  // a finite value too large to scale by 1e4 is written as it is, not as Infinity (rule 8)
  const scaled = Math.round(v * 1e4) / 1e4;
  const r = Number.isFinite(scaled) ? scaled : v;
  if (number) return Object.is(r, -0) ? 0 : r;
  const s = String(Object.is(r, -0) ? 0 : r);
  if (!s.includes("e")) return s.includes(".") ? s : `${s}.`;
  return s.includes(".") ? s.replace("e", "E") : s.replace("e", ".E");
}

/** A record field's value as IFC's typed value: IfcBoolean, IfcLabel or IfcReal; $ when it has none. */
export function ifcValue(f: RecordField): string {
  const v = f.value;
  if (typeof v === "boolean") return `IFCBOOLEAN(.${v ? "T" : "F"}.)`;
  // a field openvwx can't read is ""
  if (typeof v === "string") return f.kind === "other" ? "$" : `IFCLABEL(${stepString(v)})`;
  // an integer field is an IfcInteger, as the file gave it (an IfcInteger read in is an integer, and an IfcReal stays real)
  if (!Number.isFinite(v)) return "$";
  if (f.kind === "integer" && Number.isSafeInteger(Math.round(v))) return `IFCINTEGER(${Math.round(v)})`;
  return `IFCREAL(${real(v)})`;
}

/**
 * A class the writer gives an object: the plug-in name it matches (`test`), the IFC4 and IFC4X3 entity (`entity`), the
 * IFC2X3 entity when it is not the same (`entity2x3`), and the attributes after Tag each one takes in IFC4 and IFC4X3
 * (`tail`) and in IFC2X3 (`tail2x3`).
 */
interface ClassKind {
  readonly test: RegExp;
  readonly entity: string;
  readonly entity2x3?: string;
  readonly tail: string;
  readonly tail2x3: string;
}

/**
 * IFC classes for objects whose plug-in names say what they are, with the attributes after Tag each
 * one takes in IFC4 and IFC4X3 (`tail`) and in IFC2X3 (`tail2x3`), which has fewer and makes a roof's
 * and a stair's shape type mandatory (not defaulted to $).
 */
const CLASSES: readonly ClassKind[] = [
  { test: /curtain/i, entity: "IFCCURTAINWALL", tail: ",$", tail2x3: "" },
  { test: /wall/i, entity: "IFCWALL", tail: ",$", tail2x3: "" },
  { test: /slab|floor/i, entity: "IFCSLAB", tail: ",.NOTDEFINED.", tail2x3: ",.NOTDEFINED." },
  { test: /roof/i, entity: "IFCROOF", tail: ",$", tail2x3: ",.NOTDEFINED." },
  { test: /door/i, entity: "IFCDOOR", tail: ",$,$,$,$,$", tail2x3: ",$,$" },
  { test: /window/i, entity: "IFCWINDOW", tail: ",$,$,$,$,$", tail2x3: ",$,$" },
  { test: /stair/i, entity: "IFCSTAIR", tail: ",$", tail2x3: ",.NOTDEFINED." },
  { test: /column|pillar/i, entity: "IFCCOLUMN", tail: ",$", tail2x3: "" },
  { test: /beam|joist/i, entity: "IFCBEAM", tail: ",$", tail2x3: "" },
  { test: /railing|handrail/i, entity: "IFCRAILING", tail: ",$", tail2x3: ",$" },
];
/**
 * The classes an element brought in from an IFC is written back as, by the class it kept, besides CLASSES: none is
 * taken from a plug-in's name. Each IFC4 class is written as itself in IFC4 and IFC4X3; in IFC2X3, which has no such
 * class, it is written as the IFC2X3 class it falls under (`entity2x3`), the nearest supertype IFC2X3 has:
 *   IfcFurniture: IFC2X3 has no IfcFurniture (only IfcFurnitureStandard, a control); its supertype IfcFurnishingElement
 *     is in IFC2X3_TC1.exp (ENTITY IfcFurnishingElement SUBTYPE OF IfcElement).
 *   IfcDuctSegment, IfcPipeSegment, IfcCableSegment, IfcCableCarrierSegment: supertype IfcFlowSegment (IFC2X3_TC1.exp).
 *   IfcDuctFitting, IfcPipeFitting, IfcCableFitting, IfcCableCarrierFitting: supertype IfcFlowFitting (IFC2X3_TC1.exp).
 *   IfcAirTerminal, IfcSanitaryTerminal, IfcLightFixture, IfcOutlet, IfcSpaceHeater: supertype IfcFlowTerminal.
 *   IfcPump, IfcFan, IfcCompressor: supertype IfcFlowMovingDevice (IFC2X3 has no IfcPump, IfcFan or IfcCompressor).
 *   IfcValve, IfcDamper: supertype IfcFlowController (IFC2X3 has no IfcValve or IfcDamper).
 *   IfcBoiler: supertype IfcEnergyConversionDevice.
 * The IFC4 supertypes are those of the IFC4 schema (ifcopenshell 0.9's, 2026-12-08); the IFC2X3 names are checked against
 * the IFC2X3 EXPRESS. The tails as CLASSES' (the attributes each schema has after the Tag, where a PredefinedType is `$`
 * unless the element kept one: its slot and values are in ifcPredefined.ts).
 */
const KEPT_ONLY: readonly ClassKind[] = [
  { test: /(?!)/, entity: "IFCMEMBER", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCPLATE", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCCOVERING", tail: ",$", tail2x3: ",$" },
  { test: /(?!)/, entity: "IFCFURNITURE", entity2x3: "IFCFURNISHINGELEMENT", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCFURNISHINGELEMENT", tail: "", tail2x3: "" },
  { test: /(?!)/, entity: "IFCMECHANICALFASTENER", tail: ",$,$,$", tail2x3: ",$,$" },
  { test: /(?!)/, entity: "IFCDISTRIBUTIONFLOWELEMENT", tail: "", tail2x3: "" },
  { test: /(?!)/, entity: "IFCFLOWSEGMENT", tail: "", tail2x3: "" },
  { test: /(?!)/, entity: "IFCDUCTSEGMENT", entity2x3: "IFCFLOWSEGMENT", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCPIPESEGMENT", entity2x3: "IFCFLOWSEGMENT", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCCABLESEGMENT", entity2x3: "IFCFLOWSEGMENT", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCCABLECARRIERSEGMENT", entity2x3: "IFCFLOWSEGMENT", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCFLOWFITTING", tail: "", tail2x3: "" },
  { test: /(?!)/, entity: "IFCDUCTFITTING", entity2x3: "IFCFLOWFITTING", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCPIPEFITTING", entity2x3: "IFCFLOWFITTING", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCCABLEFITTING", entity2x3: "IFCFLOWFITTING", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCCABLECARRIERFITTING", entity2x3: "IFCFLOWFITTING", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCFLOWTERMINAL", tail: "", tail2x3: "" },
  { test: /(?!)/, entity: "IFCAIRTERMINAL", entity2x3: "IFCFLOWTERMINAL", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCSANITARYTERMINAL", entity2x3: "IFCFLOWTERMINAL", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCLIGHTFIXTURE", entity2x3: "IFCFLOWTERMINAL", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCOUTLET", entity2x3: "IFCFLOWTERMINAL", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCSPACEHEATER", entity2x3: "IFCFLOWTERMINAL", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCFLOWMOVINGDEVICE", tail: "", tail2x3: "" },
  { test: /(?!)/, entity: "IFCPUMP", entity2x3: "IFCFLOWMOVINGDEVICE", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCFAN", entity2x3: "IFCFLOWMOVINGDEVICE", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCCOMPRESSOR", entity2x3: "IFCFLOWMOVINGDEVICE", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCFLOWCONTROLLER", tail: "", tail2x3: "" },
  { test: /(?!)/, entity: "IFCVALVE", entity2x3: "IFCFLOWCONTROLLER", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCDAMPER", entity2x3: "IFCFLOWCONTROLLER", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCFLOWSTORAGEDEVICE", tail: "", tail2x3: "" },
  { test: /(?!)/, entity: "IFCENERGYCONVERSIONDEVICE", tail: "", tail2x3: "" },
  { test: /(?!)/, entity: "IFCBOILER", entity2x3: "IFCENERGYCONVERSIONDEVICE", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCRAMP", tail: ",$", tail2x3: ",.NOTDEFINED." },
  // a stair's flight or a ramp's flight (the parts of an IfcStair or IfcRamp): IFC2X3's flights have no PredefinedType, and
  // IFC2X3's IfcRampFlight no attribute at all (the IFC2X3 TC1 EXPRESS); IFC4's and IFC4X3's have one after the four
  // (stair) or none (ramp) of their own
  { test: /(?!)/, entity: "IFCSTAIRFLIGHT", tail: ",$,$,$,$,$", tail2x3: ",$,$,$,$" },
  { test: /(?!)/, entity: "IFCRAMPFLIGHT", tail: ",$", tail2x3: "" },
  { test: /(?!)/, entity: "IFCFOOTING", tail: ",$", tail2x3: ",$" },
];
const WALL_TYPE = 68;

/** The triangles (9 floats each, mm, z up) of a prism over `ring` from `z0` up to `z1`: each of its faces cut by earcut. */
export function prismTriangles(ring: readonly { x: number; y: number }[], z0: number, z1: number): number[] {
  const out: number[] = [];
  for (const face of prismFaces(ring, z0, z1)) {
    const flat: number[] = [];
    for (let k = 0; k < face.length; k += 3) flat.push(face[k], face[k + 1]);
    const index = earcut(flat);
    for (let t = 0; t < index.length; t += 3)
      for (const k of index.slice(t, t + 3)) out.push(face[3 * k], face[3 * k + 1], face[3 * k + 2]);
  }
  return out;
}

/**
 * The IFC file of the meshes on `layerIds`, as text, in the given IFC version (IFC4 when none is asked for), joined into
 * one string; a big model's file is written with exportIfcParts.
 */
export function exportIfc(
  doc: VwxDocument,
  layerIds: ReadonlySet<string>,
  fileName: string,
  now = new Date(),
  version: IfcVersion = IFC_DEFAULT,
): string {
  return exportIfcParts(doc, layerIds, fileName, now, version).join("");
}

/** `n` random bytes (getRandomValues fills at most 65,536 at a time). */
function randomPool(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let at = 0; at < n; at += 65536) crypto.getRandomValues(out.subarray(at, Math.min(n, at + 65536)));
  return out;
}

/**
 * The gate while ifc.wasm is not warm (its first call compiles the writer's code it reaches: V8 compiles each function the
 * first time it runs, about 200 KB of it, 4 ms): a drawing whose meshes on the layers hold this many numbers, or with
 * MODULE_OBJECTS objects on them, goes to the module. In fresh Node processes (2026-12-14, ifcExportRoute.check.ts, the
 * median of three), on that first call: made-up terrain of 3,006 numbers over a public sample of 76 objects is level
 * (6.68 ms against 6.66) and from 4,014 numbers every input wins (7.30 against 7.89; 5,004 numbers 6.44 to 7.13 against
 * 8.20 to 8.49), so 5,000 keeps a margin.
 */
export const MODULE_MESH_FLOATS = 5000;

/**
 * The objects on the layers from which a never-warmed ifc.wasm writes a drawing with too few mesh numbers for
 * MODULE_MESH_FLOATS. Since the routed export sends the module only what it reads (gatherIfcSlim), an object that is
 * neither a mesh's nor a Space nor identified costs it nothing to cross, and the gather itself skips its object, wall and
 * slab: 10,000 made-up plug-in objects with two records each are written in 6.2 to 6.7 ms against 9.2 to 10.0 on the
 * first call, while 1,000 lose (3.8 against 3.5 to 3.6). A public sample of 8,048 objects and no meshes wins by little
 * (11.7 to 12.0 against 12.8), so 10,000 keeps a margin.
 */
export const MODULE_OBJECTS = 10_000;

/**
 * The gate once the module is warm (`wasm.warm(100)`: the warm-up below, which the editor runs while Export IFC's options
 * are asked, or an earlier export): a drawing whose meshes on the layers hold this many numbers, or with
 * MODULE_WARM_OBJECTS objects on them, goes to the module. Its first export is no longer a compile then, and since the GUID
 * pool is sized to the drawing (guidPoolFor) the module wins warm on every input timed, the smallest included (made-up
 * terrain of 108 numbers on one object: 0.038 ms against 0.066; 306 numbers 0.048 against 0.103). The floors keep the
 * tiniest drawings, where either side takes a few microseconds, in the TypeScript.
 */
export const MODULE_WARM_FLOATS = 300;

/**
 * The objects from which a warm ifc.wasm writes a drawing with fewer mesh numbers than MODULE_WARM_FLOATS. With no meshes
 * at all the module wins on 54 objects with long records (public samples: 0.050 ms against 0.071) and on 10 made-up ones
 * (0.013 against 0.031); 7 lost (0.036 against 0.032) while every export drew 64 KB of random bytes for its GUIDs.
 */
export const MODULE_WARM_OBJECTS = 50;

/**
 * The IFC file in pieces, which join to the text exportIfc gives. A drawing with enough mesh numbers or objects on the
 * layers (moduleWritesIfc) is written by ifc.wasm (op 100, the same text), sent only what the writers read
 * (gatherIfcSlim). Below that the module's fixed costs (its first call's compile, unwarmed; the call itself) are more than
 * it gains. bedlam v2 (4,029,552 numbers): 344 ms against 1,158 on the first call (543 before the writer's input was moved
 * rather than copied, its maps hashed with Fx and its lines built without format!, 2026-12-14). The module hands back a
 * case it doesn't write (a lone surrogate, a GUID pool that runs short), and the TypeScript writes it. With a `sink`, each
 * piece is handed to it in order and the answer is empty (writeIfc).
 */
export function exportIfcParts(
  doc: VwxDocument,
  layerIds: ReadonlySet<string>,
  fileName: string,
  now = new Date(),
  version: IfcVersion = IFC_DEFAULT,
  sink?: (piece: string) => void,
): string[] {
  const input = gatherIfcForModule(doc, layerIds, fileName, now, version);
  if (input) return writeGathered(input, sink);
  return writeIfc(gatherIfc(doc, layerIds, fileName, now, version, null), sink);
}

/**
 * What ifc.wasm writes for a drawing, gathered on the page as plain data (gatherIfcSlim, with its GUID pool), or null when
 * the module will not write it (ifc.wasm not in use here, or the drawing is under the route's gate). The gathered input
 * is a copy of what the writer reads, so a worker can write it while the drawing goes on being edited (writeIfcModule).
 */
export function gatherIfcForModule(doc: VwxDocument, layerIds: ReadonlySet<string>, fileName: string, now: Date, version: IfcVersion): IfcInput | null {
  if (!wasm.inUse() || !moduleWritesIfc(ifcMeshFloats(doc, layerIds), ifcLayerObjects(doc, layerIds))) return null;
  const input = gatherIfcSlim(doc, layerIds, fileName, now, version);
  input.guidPool = guidPoolFor(input);
  return input;
}

/**
 * The most triangles ifc.wasm writes as IFC2X3, whose faces are three lines a triangle: past about 2.5 million the lines and
 * the file no longer fit the module's 4 GB, and it hands the drawing back after filling them (8.3 million triangles: 8 s and
 * 4 GB for nothing). The TypeScript writer, which gives its text away in pieces, writes those. The other versions' face sets
 * are a few lines a mesh, and 8.3 million triangles fit.
 */
export const MODULE_2X3_TRIANGLES = 2_000_000;

/** Whether a gathered drawing is one ifc.wasm has the room to write (MODULE_2X3_TRIANGLES). */
export function moduleHasRoom(input: IfcInput): boolean {
  if (input.version !== "2x3") return true;
  let floats = 0;
  for (const m of input.meshes) floats += m.triangles.length;
  return floats <= MODULE_2X3_TRIANGLES * 9;
}

/** The file in pieces, as ifc.wasm writes a gathered input (gatherIfcForModule); NO_WASM when the module hands the case back. */
export function writeIfcModule(input: IfcInput): string[] | typeof NO_WASM {
  const out = wasm.call(100, input);
  return out === NO_WASM ? NO_WASM : (out as string[]);
}

/**
 * The file in pieces from a gathered input, wherever it is written: ifc.wasm when it is in use there, else the TypeScript
 * writer, which gives the same text from the gathered input (gatherIfcSlim's note; ifcWriteWasm.check.ts). With a `sink`,
 * each piece is handed to it in order and the answer is empty (writeIfc).
 */
export function writeGathered(input: IfcInput, sink?: (piece: string) => void): string[] {
  const out = moduleHasRoom(input) ? writeIfcModule(input) : NO_WASM;
  if (out === NO_WASM) return writeIfc(input, sink);
  if (!sink) return out;
  for (const piece of out) sink(piece);
  return [];
}

/** What the route's gate reads: the numbers in the meshes on the layers (nine a triangle). */
export function ifcMeshFloats(doc: VwxDocument, layerIds: ReadonlySet<string>): number {
  let floats = 0;
  for (const m of doc.model3d()) if (layerIds.has(m.layerId)) floats += m.triangles.length;
  return floats;
}

/** What the route's gate reads too: the objects on the layers (objects(layerId), as the gather lists them). */
export function ifcLayerObjects(doc: VwxDocument, layerIds: ReadonlySet<string>): number {
  let n = 0;
  for (const id of layerIds) n += doc.objects(id).length;
  return n;
}

/**
 * The route's gate: whether ifc.wasm writes a drawing whose meshes on the layers hold `floats` numbers, with `objects`
 * objects on those layers, warm (`wasm.warm(100)`) or not (ifcExportRoute.check.ts times both writers either side of
 * both gates, each first call in a fresh process). Until 2026-12-14 it also wanted 40 numbers an object warm and 60
 * unwarmed, when the module was sent every object on the layers with its records (1.5 to 5 µs an object to cross: a
 * public sample of 8,048 objects and no meshes 15.6 ms against 2.9 warm, 1.84 against 2.62 since gatherIfcSlim).
 */
export function moduleWritesIfc(floats: number, objects: number): boolean {
  return wasm.warm(100) ? floats >= MODULE_WARM_FLOATS || objects >= MODULE_WARM_OBJECTS : floats >= MODULE_MESH_FLOATS || objects >= MODULE_OBJECTS;
}

/**
 * The random bytes the module draws its GUIDs from: a dozen a mesh and object, two a record (its property set and its
 * relation), four a layer (its storey's relations) and 64 for the file's frame. A pool that runs short is handed back, and
 * the TypeScript writes the file. (It was 4,096 GUIDs more and none a record or layer until 2026-12-14: 64 KB of random
 * bytes drawn and copied in for every export, most of the module's time on a small drawing.)
 */
export function guidPoolFor(input: IfcInput): Uint8Array {
  let records = 0;
  for (const e of input.entries) records += e.records.length;
  return randomPool(16 * (12 * (input.meshes.length + input.entries.length) + 2 * records + 4 * input.layerIds.length + 64));
}

/**
 * The warm-up's input: what gatherIfcSlim gives for a drawing of one design layer holding one solid, a box of 1000 by 800
 * by 600, as IFC4 (the writer's usual path: the project, site, building and storey, the element and its faceted shape and
 * style).
 */
function warmInput(): IfcInput {
  const layerId = "warm-layer";
  const id = "warm-solid";
  const c = (i: number): number[] => [i & 1 ? 1000 : 0, i & 2 ? 800 : 0, i & 4 ? 600 : 0];
  const quads = [[0, 2, 3, 1], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5], [4, 5, 7, 6]];
  const triangles = Float32Array.from(quads.flatMap(([a, b, d, e]) => [...c(a!), ...c(b!), ...c(d!), ...c(a!), ...c(d!), ...c(e!)]));
  const object: IfcObject = { id, parentId: null, kind: "other", name: undefined, insertion: undefined, turned: undefined, shape: null, type: 84, typeName: "solid" };
  return {
    version: "4",
    fileName: "warm.vwx",
    nowMs: 0,
    layerIds: [layerId],
    units: "Millimeters",
    layers: [{ id: layerId, name: "Warm", elevation: 0, story: 0 }],
    stories: [],
    resources: [],
    meshes: [{ objectId: id, layerId, triangles, color: "#4080c0", opacity: 1, texture: -1, uvs: undefined, textureClamp: undefined, partId: undefined, insertId: undefined }],
    layerObjects: [],
    gridLines: [],
    spacesOn: [{ layerId, spaces: [] }],
    entries: [{ id, object, records: [], wall: null, slab: null }],
    guidPool: null,
  };
}

// ifc.wasm's writer's warm-up (format's WasmSlot.warmWith; the editor runs it while Export IFC's options are asked,
// web/src/app/formatWarm.ts): warmInput written by operation 100 with its GUID pool, so the writer's usual code runs
// once and its first export of a drawing is no longer a compile (ifcExportRoute.check.ts times both).
wasm.warmWith(() => {
  const input = warmInput();
  input.guidPool = guidPoolFor(input);
  return [[100, input]];
});

/**
 * The TypeScript writer: what the document gives for the layers (gatherIfc), then every line written from that alone
 * (writeIfc). Its GUIDs are drawn from the engine, so the output differs from run to run only in them.
 */
export function exportIfcPartsTs(doc: VwxDocument, layerIds: ReadonlySet<string>, fileName: string, now = new Date(), version: IfcVersion = IFC_DEFAULT): string[] {
  return writeIfc(gatherIfc(doc, layerIds, fileName, now, version, null));
}

/** A Space as the writer reads it: spaceOf's id, layer, plug-in format and parameters, and netBoundaryOf's ring. */
export interface IfcSpaceInput {
  id: string;
  layerId: string;
  format: number;
  fields: RecordField[];
  ring: Pt[] | null;
}

/** What the writer reads of one object by its id: the object, its records, and its wall and slab information (null when none). */
export interface IfcEntryInput {
  id: string;
  object: IfcObject | null;
  records: ObjectRecord[];
  wall: WallInfo | null;
  slab: SlabInfo | null;
}

/**
 * Everything writeIfc reads, as plain data: the document's answers for the chosen layers (gatherIfc), and the bytes the
 * file's GUIDs are made from (16 a GUID, in the order they are written; null draws them from the engine).
 */
export interface IfcInput {
  version: IfcVersion;
  fileName: string;
  /** `now` as its milliseconds since the epoch */
  nowMs: number;
  /** the chosen layers, in the order the caller gave them */
  layerIds: string[];
  /** the document's length units, as doc.info.units gives them */
  units: string;
  layers: IfcLayer[];
  stories: IfcStory[];
  /** the texture resources with an image (the writer keeps the PNG and JPEG ones) */
  resources: IfcResource[];
  /** the model's meshes on the chosen layers, in model order */
  meshes: IfcMesh[];
  /** each chosen layer's objects, as objects(layerId) lists them, with only what the writers read of them (layerObjectOf) */
  layerObjects: { layerId: string; objects: LayerObject[] }[];
  /** each chosen layer's grid lines, for the layers that have some (gridLinesOf) */
  gridLines: { layerId: string; lines: GridLine[] }[];
  /** each chosen layer's Space objects, in drawing order (spacesOnLayer) */
  spacesOn: { layerId: string; spaces: IfcSpaceInput[] }[];
  /** the objects the writer reads by id: the top-level objects on the chosen layers, and the meshes' objects, parts and insertions */
  entries: IfcEntryInput[];
  guidPool: Uint8Array | null;
}

/** What the writers read of a layer's object's shape: a grid's lines, circles and labels (gridElementOf). */
export type LayerShape = Pick<Shape, "kind" | "points" | "center" | "rx" | "ry" | "sweepAngle">;

/**
 * What the writers read of an object on a chosen layer: whether it is a top-level Space or grid plug-in (its id, for its
 * records), where such a plug-in sits and its name, and a grid's descendants (their kinds, parents and shapes).
 */
export type LayerObject = Pick<ObjectInfo, "id" | "parentId" | "kind" | "name" | "insertion" | "turned"> & { shape: LayerShape | null };

/**
 * An object as layerObjects carries it: the fields LayerObject names, and a shape's points only for a line (the one shape
 * whose points a writer reads). The rest of an object (its other shape fields, attributes, bounds) is left out, since it
 * crosses to ifc.wasm as bytes: about a quarter of the module's time on an object-heavy drawing (Ladybug's 15,946 objects,
 * 103 ms against 78 slim), and the TypeScript reads the same fields of the same copy.
 */
export function layerObjectOf(o: ObjectInfo): LayerObject {
  const sh = o.shape;
  return {
    id: o.id,
    parentId: o.parentId,
    kind: o.kind,
    name: o.name,
    insertion: o.insertion,
    turned: o.turned,
    shape: sh ? { kind: sh.kind, points: sh.kind === "line" ? sh.points : [], center: sh.center, rx: sh.rx, ry: sh.ry, sweepAngle: sh.sweepAngle } : null,
  };
}

/** The class an imported IfcGrid's axes and labels are on (read.ts). */
const GRID_CLASS = "IfcGrid";

/** A line of a grid: the object it is drawn by, its label ("" for none) and its corners in plan. */
export interface GridLine {
  id: string;
  tag: string;
  points: Pt[];
}

/**
 * The grid lines among a layer's objects: each group the Grid Line tool made (its record), as its longest line with the
 * text in its bubble, and each axis brought in with an IfcGrid (its class), with the label at one of its ends. `format`
 * and `cls` say whether the drawing has that record format and that class at all.
 */
function gridLinesOf(doc: VwxDocument, objects: readonly ObjectInfo[], format: boolean, cls: number | null): GridLine[] {
  const out: GridLine[] = [];
  const isAxis = (o: ObjectInfo): boolean =>
    (o.shape?.kind === "line" || o.shape?.kind === "polyline") && !o.shape.closed && o.shape.points.length >= 2 && o.shape.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const labels = new Map<string, string>();
  const marked = new Map<string, { label: string; text: string; points: Pt[] | null; length: number }>();
  for (const o of objects) {
    if (format && o.kind === "group") {
      const field = doc.records(o.id).find((r) => !r.parametric && r.name === GRID_LINE_RECORD)?.fields.find((f) => f.name === GRID_LINE_LABEL);
      if (field) marked.set(o.id, { label: String(field.value ?? ""), text: "", points: null, length: 0 });
    } else if (cls !== null && o.classIndex === cls && o.shape?.kind === "text" && o.shape.anchor) {
      labels.set(`${o.shape.anchor.x},${o.shape.anchor.y}`, o.shape.text ?? "");
    }
  }
  for (const o of objects) {
    const g = o.parentId ? marked.get(o.parentId) : undefined;
    if (g) {
      if (o.shape?.kind === "text") g.text ||= (o.shape.text ?? "").trim();
      else if (isAxis(o)) {
        const points = o.shape!.points;
        let length = 0;
        for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
        if (length > g.length) Object.assign(g, { points, length });
      }
    } else if (cls !== null && o.classIndex === cls && isAxis(o)) {
      const points = o.shape!.points;
      const at = (p: Pt): string | undefined => labels.get(`${p.x},${p.y}`);
      out.push({ id: o.id, tag: at(points[0]) ?? at(points[points.length - 1]) ?? "", points });
    }
  }
  for (const [id, g] of marked) if (g.points) out.push({ id, tag: g.text || g.label, points: g.points });
  return out;
}

/** gridLinesOf for each layer that has some. */
function gridLinesOn(doc: VwxDocument, layerIds: readonly string[]): IfcInput["gridLines"] {
  const format = doc.recordFormats().some((f) => f.name === GRID_LINE_RECORD);
  const cls = doc.classes().find((c) => c.name === GRID_CLASS)?.index ?? null;
  if (!format && cls === null) return [];
  return layerIds.map((layerId) => ({ layerId, lines: gridLinesOf(doc, doc.objects(layerId), format, cls) })).filter((l) => l.lines.length > 0);
}

/** What the writers read of a mesh (Mesh3D's edges, class and the rest are never read). */
export type IfcMesh = Pick<Mesh3D, "objectId" | "layerId" | "triangles" | "color" | "opacity" | "texture" | "uvs" | "textureClamp" | "partId" | "insertId">;
/** What the writers read of an object by its id: a layer object's fields, its type and its type's name. */
export type IfcObject = LayerObject & Pick<ObjectInfo, "type" | "typeName">;
/** What the writers read of a layer, a story and a texture resource. */
export type IfcLayer = Pick<LayerInfo, "id" | "name" | "elevation" | "story">;
export type IfcStory = Pick<StoryInfo, "index" | "name">;
export type IfcResource = Pick<ResourceInfo, "index" | "kind" | "image">;

/** Vectorworks' IFC identity record's name (vwRecord in writeIfcInner: NNA_TIfcSpace, NNA_TIfcBeam, ...). */
const IDENTITY_RECORD = /^NNA_TIfc[A-Za-z]+$/;

/**
 * gatherIfc as ifc.wasm is sent it (the routed export): only what the writers read, so a drawing of many objects and few
 * meshes no longer copies each object, with its records, into the module. writeIfc gives the same text from it as from
 * gatherIfc's (ifcWriteWasm.check.ts and ifcExportRoute.check.ts hold them to it). It leaves out:
 * - each mesh's edges, class and texture part, each object's attributes, class and bounds, each layer's view and page,
 *   each story's levels, each resource's preview, and the resources no textured mesh shows (pictures are only looked up
 *   by a mesh's texture, when it has uvs);
 * - the entries of top-level objects that are neither a mesh's object, part or insertion, nor a Space, nor carry an
 *   identity record (NNA_TIfc...): writeIfcInner reads such an object by its id only to look for that record, on its
 *   layer's list, and a layer whose objects carry none is not listed (its objects are read for its identified Spaces and
 *   grids alone). On a layer that does carry one, the others are entries with no records (their records hold no identity
 *   record, so vwRecord finds none, and nothing else of theirs is read).
 */
export function gatherIfcSlim(doc: VwxDocument, layerIds: ReadonlySet<string>, fileName: string, now: Date, version: IfcVersion): IfcInput {
  if (!(IFC_VERSIONS as readonly string[]).includes(version)) {
    throw new Error(`Rodeo doesn't write IFC ${version} (it writes ${IFC_VERSIONS.join(", ")})`);
  }
  const ids = [...layerIds];
  const meshes: IfcMesh[] = [];
  const wanted = new Set<string>();
  const shown = new Set<number>();
  for (const m of doc.model3d()) {
    if (!layerIds.has(m.layerId)) continue;
    meshes.push({
      objectId: m.objectId,
      layerId: m.layerId,
      triangles: m.triangles,
      color: m.color,
      opacity: m.opacity,
      texture: m.texture,
      uvs: m.uvs,
      textureClamp: m.textureClamp,
      partId: m.partId,
      insertId: m.insertId,
    });
    wanted.add(m.objectId);
    if (m.partId) wanted.add(m.partId);
    if (m.insertId) wanted.add(m.insertId);
    if (m.texture > 0 && m.uvs) shown.add(m.texture);
  }
  const spacesOn = ids.map((layerId) => ({
    layerId,
    spaces: spacesOnLayer(doc, layerId).map((sp) => ({ id: sp.id, layerId: sp.layerId, format: sp.format, fields: [...sp.fields], ring: netBoundaryOf(doc, sp.id) })),
  }));
  for (const { spaces } of spacesOn) for (const sp of spaces) wanted.add(sp.id);
  const records = new Map<string, ObjectRecord[]>();
  const layerObjects: { layerId: string; objects: LayerObject[] }[] = [];
  const plain: string[] = [];
  for (const layerId of ids) {
    const objects = doc.objects(layerId);
    let identified = false;
    const others: string[] = [];
    for (const o of objects) {
      if (o.parentId) continue;
      const own = doc.records(o.id);
      if (own.some((r) => IDENTITY_RECORD.test(r.name ?? ""))) {
        identified = true;
        wanted.add(o.id);
      }
      if (wanted.has(o.id)) records.set(o.id, own);
      else others.push(o.id);
    }
    if (!identified) continue;
    layerObjects.push({ layerId, objects: objects.map(layerObjectOf) });
    for (const id of others) plain.push(id); // not a spread: a drawing's objects on a layer can run past the arguments limit
  }
  const entries: IfcEntryInput[] = [];
  for (const id of wanted) {
    const o = doc.object(id);
    entries.push({ id, object: o ? ifcObjectOf(o) : null, records: records.get(id) ?? doc.records(id), wall: doc.wall(id), slab: doc.slab(id) });
  }
  for (const id of plain) entries.push({ id, object: null, records: [], wall: null, slab: null });
  return {
    version,
    fileName,
    nowMs: now.getTime(),
    layerIds: ids,
    units: doc.info.units,
    layers: doc.layers().map((l) => ({ id: l.id, name: l.name, elevation: l.elevation, story: l.story })),
    stories: doc.stories().map((st) => ({ index: st.index, name: st.name })),
    resources: doc.resources().flatMap((r) => (r.kind === "texture" && r.image && shown.has(r.index) ? [{ index: r.index, kind: r.kind, image: r.image }] : [])),
    meshes,
    layerObjects,
    gridLines: gridLinesOn(doc, ids),
    spacesOn,
    entries,
    guidPool: null,
  };
}

/** An object as gatherIfcSlim's entries carry it: layerObjectOf's fields, its type and its type's name. */
export function ifcObjectOf(o: ObjectInfo): IfcObject {
  const sh = o.shape;
  return {
    id: o.id,
    parentId: o.parentId,
    kind: o.kind,
    name: o.name,
    insertion: o.insertion,
    turned: o.turned,
    shape: sh ? { kind: sh.kind, points: sh.kind === "line" ? sh.points : [], center: sh.center, rx: sh.rx, ry: sh.ry, sweepAngle: sh.sweepAngle } : null,
    type: o.type,
    typeName: o.typeName,
  };
}

/**
 * The data writeIfc writes from, read from the document for `layerIds` with the calls the writer made when it read the
 * document itself. Throws for an IFC version it doesn't write.
 */
export function gatherIfc(doc: VwxDocument, layerIds: ReadonlySet<string>, fileName: string, now: Date, version: IfcVersion, randomBytes: Uint8Array | null): IfcInput {
  if (!(IFC_VERSIONS as readonly string[]).includes(version)) {
    throw new Error(`Rodeo doesn't write IFC ${version} (it writes ${IFC_VERSIONS.join(", ")})`);
  }
  const ids = [...layerIds];
  const layerObjects = ids.map((layerId) => ({ layerId, objects: doc.objects(layerId).map(layerObjectOf) }));
  const meshes = doc.model3d().filter((m) => layerIds.has(m.layerId));
  const spacesOn = ids.map((layerId) => ({
    layerId,
    spaces: spacesOnLayer(doc, layerId).map((sp) => ({ id: sp.id, layerId: sp.layerId, format: sp.format, fields: [...sp.fields], ring: netBoundaryOf(doc, sp.id) })),
  }));
  // every object the writer reads by id: the top-level objects on the layers (Space, grid and wall candidates) and the meshes' objects
  const wanted = new Set<string>();
  for (const { objects } of layerObjects) for (const o of objects) if (!o.parentId) wanted.add(o.id);
  for (const m of meshes) {
    wanted.add(m.objectId);
    if (m.partId) wanted.add(m.partId);
    if (m.insertId) wanted.add(m.insertId);
  }
  // a mesh's element may be filed under its object's parent Space (the key of writeIfcInner's pieces)
  for (const { spaces } of spacesOn) for (const sp of spaces) wanted.add(sp.id);
  const entries = [...wanted].map((id) => ({ id, object: doc.object(id), records: doc.records(id), wall: doc.wall(id), slab: doc.slab(id) }));
  return {
    version,
    fileName,
    nowMs: now.getTime(),
    layerIds: ids,
    units: doc.info.units,
    layers: doc.layers(),
    stories: doc.stories(),
    resources: doc.resources().filter((r) => r.kind === "texture" && !!r.image),
    meshes,
    layerObjects,
    gridLines: gridLinesOn(doc, ids),
    spacesOn,
    entries,
    guidPool: randomBytes,
  };
}

/**
 * The IFC file from its gathered data, in pieces that join to its text. Reads nothing but `input`. With a `sink`, each piece
 * is handed to it as it fills and the answer is empty, so a file past a gigabyte is never whole in memory.
 */
export function writeIfc(input: IfcInput, sink?: (piece: string) => void): string[] {
  return writeIfcInner(input, null, sink).text as string[];
}

/** The methods a probe may call at the frame's end: the same closures the writer runs, on the same lines and GUID pool. */
export interface IfcProbeApi {
  add(entity: string): string;
  root(guid: string): string;
  guidFor(uuid?: string): string;
  styleOf(m: IfcMesh): string;
  texturedStyleOf(m: IfcMesh, picture: { bytes: Uint8Array; format: "PNG" | "JPEG" }): { style: string; blob: string };
  texturedSet(m: IfcMesh, elevation: number, dx: number, dy: number, turn: number, blob: string): string | null;
  faceSet(coords: string[], corners: number[][], pts: Point[]): string;
  tessellate(t: ArrayLike<number>, elevation: number, dx?: number, dy?: number, turn?: number): string | null;
  repType: string;
  // the identity steps (slice 6d), each on the writer's own closures; ids are asked in order, and the results are plain data
  vwEntityOf(id: string): string | null;
  vwClassOf(id: string): string | null;
  vwGuidOf(id: string): string | null;
  keptGuid(id: string): string | null;
  keptFieldsOf(id: string, recordName: string): [string, string][] | null;
  keptClassOf(value: unknown): string | null;
  keptClass(id: string): string | null;
  keptInTokens(entity: string | null, tokens: string[], kept: Record<string, string> | null): { moved: string | null; tokens: string[] };
  keptWholeOf(id: string): { guid: string; fields: [string, string][]; entity: string } | null;
  onceKeyOf(id: string): string | null;
  wholeElementOf(id: string, place: string): string | null;
  guidOf(id: string): string;
  pieceState(): { wallOf: [string, string][]; firstOf: [string, string][]; byLayer: [string, [string, number][]][] };
  spaceCall(fields: readonly RecordField[], method: "has" | "value" | "num" | "text" | "flag", name: string): unknown;
  // the lines written so far, and those written from a base count on (the probes of slice 6d part 2 return what they add)
  lineCount(): number;
  linesFrom(base: number): string[];
  // the property sets, quantities, layer sets, types and door and window parts (slice 6d part 2)
  propertySets(objectId: string, element: string, style?: { set: string; name: string } | null): null;
  quantity(entity: string, name: string, value: string): string;
  layerSetOf(name: string, thickness: number): { set: string; usage: string } | null;
  componentSetOf(name: string, layers: readonly BuildLayer[], axis: "AXIS2" | "AXIS3", offset: number): { set: string; usage: string };
  typeFor(key: string, withSet: boolean): { id: string; set: string | null; occurrences: string[] };
  fieldsOf(objectId: string): { name: string; value: RecordValue }[];
  parameterOf(fields: readonly RecordField[], names: readonly string[]): number | null;
  commonSetOf(objectId: string, element: string, entity: string): null;
  liningOf(objectId: string): string | null;
  textOf(fields: readonly RecordField[], name: string): string | null;
  doorPanelOf(objectId: string): { operation: string; panel: string } | null;
  windowPartsOf(objectId: string): { sets: string[]; partitioning: string | null };
  // the spaces, grids, sizes and openings' cut-outs (slice 6d part 3)
  spaceElement(spaceId: string, storeyPlace: string, elevation: number): string;
  identifiedSpace(objectId: string, storeyPlace: string): string;
  keptSpaceElement(objectId: string, shape: string, place: string): string;
  gridElementOf(objectId: string, layerId: string, storeyPlace: string): string | null;
  dimsOf(objectId: string, heights: readonly string[], widths: readonly string[]): { height: number; width: number } | null;
  sizeOf(objectId: string, heights: readonly string[], widths: readonly string[]): { height: string; width: string } | null;
  heightNames(objectId: string, entity: string): string[];
  widthNames(objectId: string, entity: string): string[];
  vwDoor(objectId: string): boolean;
  cutOf(objectId: string): number | null;
  cutsIn(): [string, number[]][];
}

/** Runs the writer to the end of its frame and calls `probe` there: the lines written so far and what the probe returns. */
export function probeIfc(input: IfcInput, probe: (api: IfcProbeApi) => unknown): { result: unknown; lines: string[] } {
  const r = writeIfcInner(input, probe);
  return { result: r.result, lines: r.lines };
}

function writeIfcInner(input: IfcInput, probe: ((api: IfcProbeApi) => unknown) | null, sink?: (piece: string) => void): { text: string[] | null; lines: string[]; result: unknown } {
  const version = input.version;
  const fileName = input.fileName;
  const now = new Date(input.nowMs);
  const layerIds = new Set(input.layerIds);
  const is2x3 = version === "2x3";
  // the GUIDs: 16 bytes a GUID from the pool, in the order they are written (the engine's own, with no pool). A pool
  // too short for the file (a model with more GUIDs than the pool has bytes) gives the rest from the engine, so the file
  // is still written: the pool is the caller's choice of random bytes, not a limit on the file.
  let poolAt = 0;
  const takeBytes = (): Uint8Array => {
    if (input.guidPool === null || poolAt + 16 > input.guidPool.length) return crypto.getRandomValues(new Uint8Array(16));
    poolAt += 16;
    return input.guidPool.subarray(poolAt - 16, poolAt);
  };
  /** ifcGuid, with its random bytes taken from the pool (a UUID of 32 hex digits takes none). */
  const guidFor = (uuid?: string): string => {
    const hex = (uuid ?? "").replace(/[^0-9a-f]/gi, "");
    if (hex.length === 32) return guidOfHex(hex);
    return ifcGuidWith(undefined, takeBytes());
  };
  const entryMap = new Map(input.entries.map((e) => [e.id, e] as const));
  const entryOf = (id: string): IfcEntryInput => {
    const e = entryMap.get(id);
    if (!e) throw new Error(`IFC writer: ${id} was not gathered`);
    return e;
  };
  const recordsOf = (id: string): ObjectRecord[] => entryOf(id).records;
  const objectOf = (id: string): IfcObject | null => entryOf(id).object;
  const wallInfoOf = (id: string): WallInfo | null => entryOf(id).wall;
  const slabInfoOf = (id: string): SlabInfo | null => entryOf(id).slab;
  const objectsByLayer = new Map(input.layerObjects.map((e) => [e.layerId, e.objects] as const));
  const objectsOn = (layerId: string): LayerObject[] => objectsByLayer.get(layerId) ?? [];
  /** a Space as spaceOf builds one from its record's fields */
  const spaceFrom = (s: IfcSpaceInput): Space => {
    const byName = new Map(s.fields.map((f): [string, RecordValue] => [f.name, f.value]));
    const value = (field: string): RecordValue | undefined => byName.get(field);
    return {
      id: s.id,
      layerId: s.layerId,
      format: s.format,
      fields: s.fields,
      has: (field) => byName.has(field),
      value,
      num: (field) => Number(value(field)) || 0,
      text: (field) => String(value(field) ?? ""),
      flag: (field) => value(field) === true,
    };
  };
  const rings = new Map<string, Pt[] | null>();
  const ringOf = (id: string): Pt[] | null => rings.get(id) ?? null;
  const is4x3 = version === "4x3";
  // The text is joined into pieces as it is written: an IFC2X3 file of 8 million triangles has 25 million lines, more than
  // a page can hold as strings of their own. A probe reads the lines themselves, so for it they are kept.
  const text = new PartsWriter(sink);
  const lines: string[] = [];
  const title = fileName.replace(/\.[^.]*$/, "") || "Project";
  for (const line of [
    "ISO-10303-21;",
    "HEADER;",
    // the model view the file follows: IFC 2x3 has the Coordination View; the Reference View came with IFC 4
    `FILE_DESCRIPTION(('ViewDefinition [${version === "2x3" ? "CoordinationView_V2.0" : "ReferenceView_V1.2"}]'),'2;1');`,
    `FILE_NAME(${stepString(`${title}.ifc`)},'${now.toISOString().slice(0, 19)}',(''),(''),'Rodeo','Rodeo','');`,
    `FILE_SCHEMA(('${SCHEMA_NAME[version]}'));`,
    "ENDSEC;",
    "DATA;",
  ]) {
    text.line(line);
  }
  let next = 1;
  const add = (entity: string): string => {
    const id = `#${next++}`;
    if (probe) lines.push(`${id}=${entity};`);
    else text.line(`${id}=${entity};`);
    return id;
  };
  // IFC2X3 needs an owner history on every rooted entity, so Rodeo makes one; from IFC4 it is optional
  let owner = "$";
  if (is2x3) {
    // IfcPerson needs a family or a given name (a rule of the EXPRESS schema), so the name is the family name
    const person = add("IFCPERSON($,'Rodeo',$,$,$,$,$,$)");
    const org = add("IFCORGANIZATION($,'Rodeo',$,$,$)");
    const app = add(`IFCAPPLICATION(${org},'','Rodeo','Rodeo')`);
    const user = add(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
    owner = add(`IFCOWNERHISTORY(${user},${app},$,.ADDED.,$,$,$,${Math.floor(now.getTime() / 1000)})`);
  }
  /** A rooted entity's GlobalId and owner history, the start of its attributes. */
  const root = (guid: string): string => `'${guid}',${owner}`;

  const origin = add("IFCCARTESIANPOINT((0.,0.,0.))");
  const placement = add(`IFCAXIS2PLACEMENT3D(${origin},$,$)`);
  const context = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${placement},$)`);
  const body = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${context},$,.MODEL_VIEW.,$)`);
  const units = add(
    `IFCUNITASSIGNMENT((${[
      add("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)"),
      add("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)"),
      add("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)"),
      add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)"),
    ].join(",")}))`,
  );
  const project = add(`IFCPROJECT(${root(guidFor())},${stepString(title)},$,$,$,$,(${context}),${units})`);
  const sitePlace = add(`IFCLOCALPLACEMENT($,${placement})`);
  const site = add(`IFCSITE(${root(guidFor())},'Site',$,$,${sitePlace},$,$,.ELEMENT.,$,$,$,$,$)`);
  const buildingPlace = add(`IFCLOCALPLACEMENT(${sitePlace},${placement})`);
  const building = add(`IFCBUILDING(${root(guidFor())},${stepString(title)},$,$,${buildingPlace},$,$,.ELEMENT.,$,$,$)`);
  add(`IFCRELAGGREGATES(${root(guidFor())},$,$,${project},(${site}))`);
  add(`IFCRELAGGREGATES(${root(guidFor())},$,$,${site},(${building}))`);

  // the Space objects on these layers: each is an IfcSpace, its volume (if shown) its children's meshes
  const spaces = new Map<string, Space>();
  const spacesOn = new Map<string, Space[]>();
  for (const entry of input.spacesOn) {
    if (!entry.spaces.length) continue;
    const list = entry.spaces.map((sp) => {
      rings.set(sp.id, sp.ring);
      return spaceFrom(sp);
    });
    spacesOn.set(entry.layerId, list);
    for (const sp of list) spaces.set(sp.id, sp);
  }

  /** The record Vectorworks keeps under an object's IFC identity (named NNA_TIfc and then the class it wrote, as NNA_TIfcBeam), or undefined. */
  const vwRecord = (objectId: string): ObjectRecord | undefined => recordsOf(objectId).find((r) => /^NNA_TIfc[A-Za-z]+$/.test(r.name ?? ""));
  /** The IFC class an object's identity record names (IFCSPACE for NNA_TIfcSpace), or undefined without a record. */
  const vwEntityOf = (objectId: string): string | undefined => {
    const record = vwRecord(objectId);
    return record ? `IFC${(record.name ?? "").slice("NNA_TIfc".length).toUpperCase()}` : undefined;
  };
  // Plug-in objects whose identity record names them an IfcSpace or an IfcGrid (the Parking Spaces and grid plug-ins). They
  // have no 3D mesh of their own, so they are found on their layers, not through the model's meshes: a space is written
  // with no body, and a grid from its straight plan lines (its axes), which are its children on the same layer.
  const identifiedOn = new Map<string, LayerObject[]>();
  const layerObjects = new Map<string, LayerObject[]>();
  for (const layerId of layerIds) {
    const list = objectsOn(layerId);
    const named = list.filter((o) => o.parentId === null && ["IFCSPACE", "IFCGRID"].includes(vwEntityOf(o.id) ?? ""));
    if (!named.length) continue;
    identifiedOn.set(layerId, named);
    layerObjects.set(layerId, list);
  }
  /**
   * The class Vectorworks' own IFC export wrote for a plug-in object (its identity record's class), as one the writer
   * writes; undefined when there is no such record or the class is one the writer doesn't write (IfcGrid, IfcSpace, ...).
   * Vectorworks names a plug-in's class by its library, so a name like "Wall Cabinet" is a furnishing and "WindowWall" a curtain wall.
   */
  const vwClassOf = (objectId: string): (typeof CLASSES)[number] | undefined => {
    const record = vwRecord(objectId);
    if (!record) return undefined;
    const entity = `IFC${(record.name ?? "").slice("NNA_TIfc".length).toUpperCase()}`;
    return CLASSES.find((c) => c.entity === entity) ?? KEPT_ONLY.find((c) => c.entity === entity);
  };
  /** The GlobalId Vectorworks wrote for a plug-in object: its identity record's IFC_UUID, encoded as IFC's GlobalId (checked against plugin.combined.01's two elements). */
  const vwGuidOf = (objectId: string): string | undefined => {
    const uuid = vwRecord(objectId)?.fields.find((f) => f.name === "IFC_UUID")?.value;
    return typeof uuid === "string" && uuid !== "" ? guidFor(uuid) : undefined;
  };
  /** the GlobalId an object brought in from an IFC keeps in its "IFC" record (meshImport.ts), when it is one */
  const keptGuid = (objectId: string): string | undefined => {
    const value = recordsOf(objectId).find((r) => r.name === "IFC")?.fields.find((f) => f.name === "GlobalId")?.value;
    return typeof value === "string" && /^[0-3][0-9A-Za-z_$]{21}$/.test(value) ? value : undefined;
  };
  // the parts of one group that keep one GlobalId (an IFC element the import split by colour) are one element again,
  // filed under the first of them; a copy of the group is another group, so its parts make elements of their own
  const firstOf = new Map<string, string>();
  /** each door or window set in a wall: the wall's id, by its own */
  const wallOf = new Map<string, string>();
  // each object's pieces (one per colour), by layer in model order; a Space's volume is filed under the Space
  const byLayer = new Map<string, Map<string, IfcMesh[]>>();
  for (const m of input.meshes) {
    if (!layerIds.has(m.layerId) || m.triangles.length < 9) continue;
    let objects = byLayer.get(m.layerId);
    if (!objects) byLayer.set(m.layerId, (objects = new Map()));
    // the object the faces are of: inside a plain group (a model brought in from a file), the part in it, so each is an
    // element of its own and not the whole group one element
    const guid = m.partId ? keptGuid(m.partId) : undefined;
    const whole = guid ? `${m.objectId}/${guid}` : null;
    if (whole && !firstOf.has(whole)) firstOf.set(whole, m.partId!);
    const own = (whole && firstOf.get(whole)) || m.partId || m.objectId;
    const parent = objectOf(own)?.parentId;
    // a door or window set in a wall has its faces filed under the wall: it is its own element, set in that wall
    // an empty insertId is no insertion (as the wall test below reads it): the key is then the object's own, not ""
    const key = m.insertId || (parent && spaces.has(parent) ? parent : own);
    if (m.insertId) wallOf.set(m.insertId, own);
    const pieces = objects.get(key);
    if (pieces) pieces.push(m);
    else objects.set(key, [m]);
  }
  const styles = new Map<string, string>();
  const styleOf = (m: IfcMesh): string => {
    const key = `${m.color}/${m.opacity}`;
    let s = styles.get(key);
    if (!s) {
      const n = parseInt(m.color.replace("#", "").slice(0, 6), 16) || 0;
      const rgb = add(`IFCCOLOURRGB($,${real(((n >> 16) & 255) / 255)},${real(((n >> 8) & 255) / 255)},${real((n & 255) / 255)})`);
      if (is2x3) {
        // IFC2X3 styles a face through a presentation style assignment, and its colour through a rendering
        const rendering = add(`IFCSURFACESTYLERENDERING(${rgb},${real(1 - m.opacity)},$,$,$,$,$,$,.FLAT.)`);
        const surface = add(`IFCSURFACESTYLE($,.BOTH.,(${rendering}))`);
        s = add(`IFCPRESENTATIONSTYLEASSIGNMENT((${surface}))`);
      } else {
        const shading = add(`IFCSURFACESTYLESHADING(${rgb},${real(1 - m.opacity)})`);
        s = add(`IFCSURFACESTYLE($,.BOTH.,(${shading}))`);
      }
      styles.set(key, s);
    }
    return s;
  };
  // the pictures the textured pieces show: each texture of the drawing with a PNG or JPEG image. IFC2X3 has no texture
  // map, so its pieces are written in their colour only.
  const pictures = new Map<number, { bytes: Uint8Array; format: "PNG" | "JPEG" }>();
  if (!is2x3) {
    for (const r of input.resources) {
      const format = r.kind === "texture" && r.image ? pictureFormat(r.image) : null;
      if (r.image && format) pictures.set(r.index, { bytes: r.image, format });
    }
  }
  // a picture's blob, written once per picture and repeat setting, and each surface style with textures (one per
  // colour, opacity, picture and repeat setting)
  const blobs = new Map<string, string>();
  const texturedStyles = new Map<string, string>();
  const texturedStyleOf = (m: IfcMesh, picture: { bytes: Uint8Array; format: "PNG" | "JPEG" }): { style: string; blob: string } => {
    // a picture that does not repeat across (u) or up (v) is clamped at its edges, as the 3D view shows it
    const repeatS = m.textureClamp?.u ? ".F." : ".T.";
    const repeatT = m.textureClamp?.v ? ".F." : ".T.";
    const key = `${m.color}/${m.opacity}/${m.texture}/${repeatS}${repeatT}`;
    const blobKey = `${m.texture}/${repeatS}${repeatT}`;
    let blob = blobs.get(blobKey);
    if (!blob) {
      // IfcBinary text: a hex digit for the unused bits of the last byte (none), then the bytes as hex
      const hex = Array.from(picture.bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
      blob = add(`IFCBLOBTEXTURE(${repeatS},${repeatT},'DIFFUSE',$,$,'${picture.format}',"0${hex}")`);
      blobs.set(blobKey, blob);
    }
    let style = texturedStyles.get(key);
    if (!style) {
      const n = parseInt(m.color.replace("#", "").slice(0, 6), 16) || 0;
      const rgb = add(`IFCCOLOURRGB($,${real(((n >> 16) & 255) / 255)},${real(((n >> 8) & 255) / 255)},${real((n & 255) / 255)})`);
      const shading = add(`IFCSURFACESTYLESHADING(${rgb},${real(1 - m.opacity)})`);
      const withTextures = add(`IFCSURFACESTYLEWITHTEXTURES((${blob}))`);
      style = add(`IFCSURFACESTYLE($,.BOTH.,(${shading},${withTextures}))`);
      texturedStyles.set(key, style);
    }
    return { style, blob };
  };
  /**
   * A textured piece's triangles as a triangulated face set, with an IfcIndexedTriangleTextureMap over it: each
   * kept triangle's three corners take their (u, v) from the piece's uvs (six numbers a triangle), in the order
   * of its corners. Null when the piece's uvs don't match its triangles, or none is left.
   */
  const texturedSet = (m: IfcMesh, elevation: number, dx: number, dy: number, turn: number, blob: string): string | null => {
    const uvs = m.uvs;
    if (!uvs || uvs.length !== (m.triangles.length / 9) * 6) return null;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const at = new Map<string, number>();
    const coords: string[] = [];
    const rows: string[] = [];
    const pairs: string[] = [];
    const texRows: string[] = [];
    // whole triangles only: a short tail past the last nine numbers is no triangle (its corners would read as NaN)
    for (let i = 0; i + 9 <= m.triangles.length; i += 9) {
      const xyzs: Point[] = [];
      for (let k = 0; k < 9; k += 3) {
        const x = m.triangles[i + k] - dx;
        const y = m.triangles[i + k + 1] - dy;
        xyzs.push([real(x * cos + y * sin, true), real(y * cos - x * sin, true), real(m.triangles[i + k + 2] - elevation, true)]);
      }
      // a triangle with a coordinate, or a (u, v), that is NaN or infinite is left out whole (see tessellate)
      const base = (i / 9) * 6;
      if (!xyzs.every((xyz) => xyz.every(Number.isFinite)) || !uvs.slice(base, base + 6).every(Number.isFinite)) continue;
      const corner: number[] = [];
      for (const xyz of xyzs) {
        const p = `(${real(xyz[0])},${real(xyz[1])},${real(xyz[2])})`;
        let n = at.get(p);
        if (n === undefined) {
          coords.push(p);
          n = coords.length;
          at.set(p, n);
        }
        corner.push(n);
      }
      if (corner[0] === corner[1] || corner[1] === corner[2] || corner[0] === corner[2]) continue;
      rows.push(`(${corner.join(",")})`);
      for (let c = 0; c < 3; c++) pairs.push(`(${real(uvs[base + 2 * c])},${real(uvs[base + 2 * c + 1])})`);
      const k = rows.length;
      texRows.push(`(${3 * k - 2},${3 * k - 1},${3 * k})`);
    }
    if (rows.length === 0) return null;
    const points = add(`IFCCARTESIANPOINTLIST3D((${coords.join(",")})${is4x3 ? ",$" : ""})`);
    const set = add(`IFCTRIANGULATEDFACESET(${points},$,.F.,(${rows.join(",")}),$)`);
    const texList = add(`IFCTEXTUREVERTEXLIST((${pairs.join(",")}))`);
    // the map's Maps is the picture (a required attribute of IFC's texture map)
    add(`IFCINDEXEDTRIANGLETEXTUREMAP((${blob}),${set},${texList},(${texRows.join(",")}))`);
    return set;
  };

  // an object imported from an IFC keeps its GlobalId in its "IFC" record (meshImport.ts), so the element written for it
  // takes that id back; an id seen already (a copied object, or an element the import split by colour) is not used twice
  const usedGuids = new Set<string>();
  // the class an imported element kept in its "IFC" record, as one the writer writes (a standard or elemented case as its plain class)
  // the attributes an imported element kept in its "IFC" record besides its GlobalId (ifcIdentity.ts: Class, Name, Description,
  // ObjectType, PredefinedType, Tag), by field name; undefined for an object with no kept GlobalId
  const keptFieldsOf = (objectId: string, recordName = "IFC"): Record<string, string> | undefined => {
    const record = recordsOf(objectId).find((r) => r.name === recordName);
    if (!record || !record.fields.some((f) => f.name === "GlobalId")) return undefined;
    // no prototype: a field named __proto__ is kept as a name like the others (a plain {} drops its text value)
    const out: Record<string, string> = Object.create(null);
    for (const f of record.fields) if (typeof f.value === "string" && f.value !== "") out[f.name] = f.value;
    return out;
  };
  /** the class an IFC class name (as an "IFC" record keeps it) is written as, or undefined when the writer doesn't write it */
  const keptClassOf = (value: string | undefined): (typeof CLASSES)[number] | undefined => {
    if (typeof value !== "string") return undefined;
    const entity = value.toUpperCase().replace(/(STANDARDCASE|ELEMENTEDCASE)$/, "");
    return CLASSES.find((c) => c.entity === entity) ?? KEPT_ONLY.find((c) => c.entity === entity);
  };
  const keptClass = (objectId: string): (typeof CLASSES)[number] | undefined =>
    keptClassOf(recordsOf(objectId).find((r) => r.name === "IFC")?.fields.find((f) => f.name === "Class")?.value as string | undefined);
  /**
   * The attributes after Tag an imported element's kept PredefinedType gives (ifcIdentity.ts), written into `tokens` in the
   * slot of the entity's schema (ifcPredefined.ts). A value the slot has no item for, or no slot at all, is not written in it:
   * it is USERDEFINED where the slot exists, and it is the ObjectType the element has none of (NOTDEFINED and USERDEFINED
   * never are). An IFC2X3 roof, stair or ramp keeps its value as its ShapeType, which is mandatory there (SHAPE_TYPES).
   * Returns the value to move into the ObjectType, or undefined.
   */
  const keptInTokens = (entity: string | undefined, tokens: string[], kept: Record<string, string> | undefined): string | undefined => {
    const slot = predefinedSlotOf(entity ?? "IFCBUILDINGELEMENTPROXY", version);
    const hasSlot = slot !== undefined && slot.at < tokens.length;
    const predefined = kept?.PredefinedType || kept?.ShapeType;
    const shapeSlot = is2x3 && entity ? shapeTypeOf(entity) : undefined;
    if (shapeSlot && kept) {
      if (predefined && shapeSlot.values.includes(predefined)) {
        tokens[0] = `.${predefined}.`;
        return undefined;
      }
      tokens[0] = ".NOTDEFINED.";
      return predefined && predefined !== "NOTDEFINED" && predefined !== "USERDEFINED" ? predefined : undefined;
    }
    if (predefined) {
      if (hasSlot && slot.values.includes(predefined)) {
        tokens[slot.at] = `.${predefined}.`;
        return undefined;
      }
      if (hasSlot && predefined !== "NOTDEFINED" && predefined !== "USERDEFINED") tokens[slot.at] = ".USERDEFINED.";
      // NOTDEFINED or USERDEFINED with no slot for it (IFC2X3's door) says nothing an ObjectType should carry
      return predefined !== "NOTDEFINED" && predefined !== "USERDEFINED" ? predefined : undefined;
    }
    // an imported element the file gave no PredefinedType is written with none, not the class's default (a slab's NOTDEFINED)
    if (kept && hasSlot) tokens[slot.at] = "$";
    return undefined;
  };
  /**
   * The whole an imported part is aggregated under (meshImport.ts writes it as the part's "IFC whole" record, from the
   * import's `whole`): its GlobalId, the fields it kept and the class it is written as. Undefined when the part has no
   * whole, or the whole's class is one the writer doesn't write (IfcElementAssembly, say): the part is then written as before.
   */
  const keptWholeOf = (objectId: string): { guid: string; fields: Record<string, string>; kind: (typeof CLASSES)[number] } | undefined => {
    const fields = keptFieldsOf(objectId, "IFC whole");
    if (!fields || !/^[0-3][0-9A-Za-z_$]{21}$/.test(fields.GlobalId ?? "")) return undefined;
    const kind = keptClassOf(fields.Class);
    return kind ? { guid: fields.GlobalId, fields, kind } : undefined;
  };
  /**
   * The key of the one element an imported object is part of: its kept GlobalId and class (its "IFC" record), and every record
   * the object has, so objects whose records differ (a copy of a Rodeo object given the same id, say) stay elements of their
   * own. Undefined for an object that is not an imported element of its own: a Rodeo object (no kept GlobalId), a door or
   * window set in a wall, a Space, a wall or slab of Rodeo's, or an object placed off the world origin (its pieces are not in
   * the file's coordinates, so they are not merged). The import gives each colour of an element's faces its own object, all
   * with the element's records and in world coordinates, so the objects with one key are one element.
   */
  const onceKeyOf = (objectId: string): string | undefined => {
    if (wallOf.has(objectId) || spaces.has(objectId)) return undefined;
    const guid = keptGuid(objectId);
    if (!guid) return undefined;
    const o = objectOf(objectId);
    if (o?.insertion || o?.type === WALL_TYPE || wallInfoOf(objectId) || slabInfoOf(objectId)) return undefined;
    return `${guid}/${JSON.stringify(recordsOf(objectId))}`;
  };
  /** the parts of each whole an imported element's parts are aggregated under, by the whole's GlobalId, with the storey each part is in */
  const wholeParts = new Map<
    string,
    { guid: string; fields: Record<string, string>; kind: (typeof CLASSES)[number]; parts: { element: string; storey: string; storeyPlace: string; elevation: number }[] }
  >();
  /**
   * A whole written as an element with no shape of its own (a roof, stair or curtain wall of its parts), in the class it kept,
   * with the attributes it kept in their slots: the same rules as an imported element's (keptInTokens), but the name and
   * tag as the file gave them, and no plug-in or object (the whole is not an object of the drawing).
   */
  const wholeElementOf = (group: { guid: string; fields: Record<string, string>; kind: (typeof CLASSES)[number] }, place: string): string => {
    const { fields, kind } = group;
    const entity = is2x3 ? (kind.entity2x3 ?? kind.entity) : kind.entity;
    const tokens = (is2x3 ? kind.tail2x3 : kind.tail).split(",").slice(1);
    const moved = keptInTokens(entity, tokens, fields);
    const typeOut = fields.ObjectType ?? moved;
    const name = fields.Name ? stepString(fields.Name) : "$";
    const description = fields.Description ? stepString(fields.Description) : "$";
    const tag = fields.Tag ? stepString(fields.Tag) : "$";
    const tail = tokens.length ? `,${tokens.join(",")}` : "";
    usedGuids.add(group.guid);
    return add(`${entity}(${root(group.guid)},${name},${description},${typeOut ? stepString(typeOut) : "$"},${place},$,${tag}${tail})`);
  };
  const guidOf = (objectId: string): string => {
    const kept = keptGuid(objectId);
    const vw = vwGuidOf(objectId);
    const guid = kept && !usedGuids.has(kept) ? kept : vw && !usedGuids.has(vw) ? vw : guidFor(objectId);
    usedGuids.add(guid);
    return guid;
  };
  // an object's records as property sets, each linked to its element: one per record with a named field, but not the
  // "IFC" record of an imported element's identity, which its GlobalId already carries
  // `style` is a wall's or slab's style name for its Reference (its Pset_WallCommon or Pset_SlabCommon): a record of that
  // set takes it as its Reference, unless the record has a Reference of its own, so the file gets one set, not two
  const propertySets = (objectId: string, element: string, style: { set: string; name: string } | null = null): void => {
    for (const record of recordsOf(objectId)) {
      if (record.name === "IFC" && record.fields.some((f) => f.name === "GlobalId")) continue;
      // the whole an imported part is aggregated under is written as the whole (keptWholeOf), not as a property set
      if (record.name === "IFC whole" && record.fields.some((f) => f.name === "GlobalId")) continue;
      // Vectorworks' own IFC identity record (IFC_UUID and instanceID) is not a property of the object either
      if (/^NNA_TIfc[A-Za-z]+$/.test(record.name ?? "")) continue;
      // a property name is unique in its set (IFC's IfcUniquePropertyName rule): a door's or window's record repeats some
      // of its 2D attribute names (2DTrimClass and 15 more, 2026-12-07), so the first of each name is the one written
      const props: string[] = [];
      const named = new Set<string>();
      if (style && record.name === style.set && !record.fields.some((f) => f.name === "Reference" && f.kind === "text" && f.value !== "")) {
        props.push(add(`IFCPROPERTYSINGLEVALUE('Reference',$,IFCIDENTIFIER(${stepString(style.name)}),$)`));
      }
      for (const f of record.fields) {
        if (!f.name || named.has(f.name)) continue;
        // an empty text is a value the drawing doesn't have (a record's fields are shared by its set, so an object the
        // file gave no FireRating to holds ""), not a property the file gave as empty: it is left out
        if (f.kind === "text" && f.value === "") continue;
        named.add(f.name);
        props.push(add(`IFCPROPERTYSINGLEVALUE(${stepString(f.name)},$,${ifcValue(f)},$)`));
      }
      if (!props.length) continue;
      const set = add(`IFCPROPERTYSET(${root(guidFor())},${stepString(record.name || "Record")},$,(${props.join(",")}))`);
      add(`IFCRELDEFINESBYPROPERTIES(${root(guidFor())},$,$,(${element}),${set})`);
    }
  };
  /** A quantity: its name, its value and (not in IFC2X3) no formula. */
  const quantity = (entity: string, name: string, value: string): string => add(`${entity}('${name}',$,$,${value}${is2x3 ? "" : ",$"})`);
  // a wall's or slab's material: a material layer set of one layer as thick as the element, named after its style (or
  // its kind); one usage for each name and thickness. Null when the thickness is none, as IFC wants a positive layer.
  // The layer set is made once per build-up and named after it; an occurrence takes it through a usage (its own
  // direction and offset), and the type of its build-up takes the set itself.
  const layerSets = new Map<string, { set: string; usage: string }>();
  const layerSetOf = (name: string, thickness: number): { set: string; usage: string } | null => {
    if (!(Number.isFinite(thickness) && thickness > 0)) return null;
    const key = `${name}/${thickness}`;
    let made = layerSets.get(key);
    if (!made) {
      const material = add(is2x3 ? `IFCMATERIAL(${stepString(name)})` : `IFCMATERIAL(${stepString(name)},$,$)`);
      const layer = add(is2x3 ? `IFCMATERIALLAYER(${material},${real(thickness)},$)` : `IFCMATERIALLAYER(${material},${real(thickness)},$,$,$,$,$)`);
      const set = add(`IFCMATERIALLAYERSET((${layer}),${stepString(name)}${is2x3 ? "" : ",$"})`);
      const usage = add(is2x3 ? `IFCMATERIALLAYERSETUSAGE(${set},.AXIS2.,.POSITIVE.,0.)` : `IFCMATERIALLAYERSETUSAGE(${set},.AXIS2.,.POSITIVE.,0.,$)`);
      made = { set, usage };
      layerSets.set(key, made);
    }
    return made;
  };
  // A wall's or slab's component layers (WallInfo.layers, SlabInfo.layers): one material layer per component, in order,
  // each as thick as it is and named (its own name, else `Component n` from 0, as Vectorworks names them), in one layer set named after the style. The
  // usage's direction is the axis the layers stack along, and its offset is where the first layer starts along it:
  // a wall's layers run across it along AXIS2 (its left) from its control line, and a slab's run down from its top along
  // AXIS3. The layers run in the direction of falling offset, since each one's thickness is its start less its end.
  const componentSetOf = (name: string, layers: readonly BuildLayer[], axis: "AXIS2" | "AXIS3", offset: number): { set: string; usage: string } => {
    const key = `${name}/${axis}/${offset}/${layersKey(layers)}`;
    let made = layerSets.get(key);
    if (!made) {
      const ids = layers.flatMap((l, i) => {
        if (!Number.isFinite(l.thickness)) return [];
        const component = stepString(l.name || `Component ${i}`);
        const material = add(is2x3 ? `IFCMATERIAL(${component})` : `IFCMATERIAL(${component},$,$)`);
        return [add(is2x3 ? `IFCMATERIALLAYER(${material},${real(l.thickness)},$)` : `IFCMATERIALLAYER(${material},${real(l.thickness)},$,$,$,$,$)`)];
      });
      const at = Number.isFinite(offset) ? offset : 0;
      const set = add(`IFCMATERIALLAYERSET((${ids.join(",")}),${stepString(name)}${is2x3 ? "" : ",$"})`);
      const usage = add(is2x3 ? `IFCMATERIALLAYERSETUSAGE(${set},.${axis}.,.NEGATIVE.,${real(at)})` : `IFCMATERIALLAYERSETUSAGE(${set},.${axis}.,.NEGATIVE.,${real(at)},$)`);
      made = { set, usage };
      layerSets.set(key, made);
    }
    return made;
  };
  // The IFC types, one per wall or slab build-up and per door, window, column or beam definition. Each keeps its
  // occurrences (related to it once the storeys are written) and, for a wall or slab, its layer set.
  const typed = new Map<string, { id: string; set: string | null; occurrences: string[] }>();
  const typeFor = (key: string, make: () => { id: string; set: string | null }): { id: string; set: string | null; occurrences: string[] } => {
    let t = typed.get(key);
    if (!t) typed.set(key, (t = { ...make(), occurrences: [] }));
    return t;
  };
  /** The parametric record's fields of an object (its plug-in's parameters), or none. */
  const fieldsOf = (objectId: string): readonly RecordField[] => recordsOf(objectId).find((r) => r.parametric)?.fields ?? [];
  /** A number parameter that is set (above zero) under one of `names`, or null. */
  const parameterOf = (fields: readonly RecordField[], names: readonly string[]): number | null => {
    for (const n of names) {
      const v = fields.find((f) => f.name === n)?.value;
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    }
    return null;
  };
  /** a door's or window's tag: its ID prefix, label and suffix (Vectorworks' D-01 and W-01), or null when it has none */
  const tagOf = (objectId: string): string | null => {
    const fields = fieldsOf(objectId);
    const tag = ["IDPrefix", "IDLabel", "IDSuffix"].map((n) => textOf(fields, n) ?? "").join("").trim();
    return tag || null;
  };
  /**
   * Pset_DoorCommon or Pset_WindowCommon from the object's own fields: its FireRating (text) and IsExternal (yes or
   * no), each only when the object has a field of that name. Rodeo's door and window parameters name neither, so
   * most objects get no such set.
   */
  const commonSetOf = (objectId: string, element: string, entity: string): void => {
    const fields = fieldsOf(objectId);
    const props: string[] = [];
    const tag = tagOf(objectId);
    if (tag) props.push(add(`IFCPROPERTYSINGLEVALUE('Reference',$,IFCIDENTIFIER(${stepString(tag)}),$)`));
    const fire = fields.find((f) => f.name === "FireRating" && typeof f.value === "string" && f.value.trim() !== "")?.value;
    if (typeof fire === "string") props.push(add(`IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL(${stepString(fire.trim())}),$)`));
    const external = fields.find((f) => f.name === "IsExternal" && typeof f.value === "boolean")?.value;
    if (typeof external === "boolean") props.push(add(`IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.${external ? "T" : "F"}.),$)`));
    if (!props.length) return;
    const name = entity === "IFCDOOR" ? "Pset_DoorCommon" : "Pset_WindowCommon";
    const set = add(`IFCPROPERTYSET(${root(guidFor())},'${name}',$,(${props.join(",")}))`);
    add(`IFCRELDEFINESBYPROPERTIES(${root(guidFor())},$,$,(${element}),${set})`);
  };
  /**
   * A door's lining (IfcDoorLiningProperties, the same in every version but for its trailing attributes): its lining
   * depth is the jamb depth and its lining thickness the jamb width, the two parameters Rodeo's door keeps for its frame.
   * Nothing is written for a door with neither. Its panel is doorPanelOf's. The lining is the door type's own property
   * set (its HasPropertySets), which is where IFC keeps a type's properties; returns its id, or null when there is none.
   */
  const liningOf = (objectId: string): string | null => {
    const fields = fieldsOf(objectId);
    const depth = parameterOf(fields, ["JambDepth"]);
    const thickness = parameterOf(fields, ["JambWidth"]);
    if (depth === null && thickness === null) return null;
    // the attributes after LiningThickness: 9 in IFC2X3, 11 from IFC4 (which adds the lining-to-panel offsets)
    const after = is2x3 ? 9 : 11;
    const values = [
      // lengths written as plain reals: a typed length attribute takes no type name in the file (as a material layer's thickness)
      depth === null ? "$" : real(depth),
      thickness === null ? "$" : real(thickness),
      ...Array<string>(after).fill("$"),
    ];
    return add(`IFCDOORLININGPROPERTIES(${root(guidFor())},'Lining',$,${values.join(",")})`);
  };
  /** A text parameter of the object's own, or null. */
  const textOf = (fields: readonly RecordField[], name: string): string | null => {
    const v = fields.find((f) => f.name === name)?.value;
    return typeof v === "string" ? v : null;
  };
  /**
   * A door's operation and panel, only for the settings Vectorworks' own IFC export shows them for (2026-12-07): a single
   * swing door (Configuration Swing, SwingOperation Single) hinged Left swinging In (the public building.door.free) or
   * hinged Right swinging Out (building.wall.with_door_window_plugins) is SINGLE_SWING_LEFT in both, as IFC names the hand
   * seen in the direction of the swing, with one IfcDoorPanelProperties, SWINGING, MIDDLE, its panel depth the door's
   * thickness. Left swinging Out and Right swinging In would be SINGLE_SWING_RIGHT by that reading, which no Vectorworks
   * file has shown, so they and every other door get neither, as before: no operation is guessed.
   */
  const doorPanelOf = (objectId: string): { operation: string; panel: string } | null => {
    const fields = fieldsOf(objectId);
    if (textOf(fields, "Configuration") !== "Swing" || textOf(fields, "SwingOperation") !== "Single") return null;
    const side = textOf(fields, "SwingHingeSide");
    const way = textOf(fields, "SwingDirection");
    if (!((side === "Left" && way === "In") || (side === "Right" && way === "Out"))) return null;
    const depth = parameterOf(fields, ["DoorThickness"]);
    const panel = add(`IFCDOORPANELPROPERTIES(${root(guidFor())},'Panel',$,${depth === null ? "$" : real(depth)},.SWINGING.,$,.MIDDLE.,$)`);
    return { operation: "SINGLE_SWING_LEFT", panel };
  };
  /**
   * A window's lining (IfcWindowLiningProperties: 7 attributes after the lining thickness in IFC2X3, 10 from IFC4), its lining
   * depth the jamb depth and its thickness the jamb width, as Vectorworks' own IFC export writes them (the public
   * building.window.free: 100 and 50), and its partitioning and panel only for the settings that export shows them for: a
   * casement (Configuration and SashOperation Casement, HingeDirection off) is SINGLE_PANEL with one
   * IfcWindowPanelProperties, SIDEHUNGRIGHTHAND, MIDDLE. Other windows get no partitioning or panel: none is guessed.
   */
  const windowPartsOf = (objectId: string): { sets: string[]; partitioning: string | null } => {
    const fields = fieldsOf(objectId);
    const sets: string[] = [];
    const depth = parameterOf(fields, ["JambDepth"]);
    const thickness = parameterOf(fields, ["JambWidth"]);
    if (depth !== null || thickness !== null) {
      const values = [depth === null ? "$" : real(depth), thickness === null ? "$" : real(thickness), ...Array<string>(is2x3 ? 7 : 10).fill("$")];
      sets.push(add(`IFCWINDOWLININGPROPERTIES(${root(guidFor())},'Lining',$,${values.join(",")})`));
    }
    const casement = textOf(fields, "Configuration") === "Casement" && textOf(fields, "SashOperation") === "Casement" && fields.find((f) => f.name === "HingeDirection")?.value === false;
    if (casement) sets.push(add(`IFCWINDOWPANELPROPERTIES(${root(guidFor())},'Panel',$,.SIDEHUNGRIGHTHAND.,.MIDDLE.,$,$,$)`));
    return { sets, partitioning: casement ? "SINGLE_PANEL" : null };
  };
  /**
   * The triangles of a face set as one representation item. IFC4 and IFC4X3 have a polygonal face set
   * over a point list, whose faces are the mesh's polygons (ifcPolygons.ts); IFC2X3 has neither, so
   * each triangle is a face of a poly loop in an open shell.
   */
  const faceSet = (coords: string[], corners: number[][], pts: Point[]): string => {
    if (is2x3) {
      const points = coords.map((p) => add(`IFCCARTESIANPOINT(${p})`));
      const faces = corners.map((c) => {
        const loop = add(`IFCPOLYLOOP((${c.map((k) => points[k - 1]).join(",")}))`);
        const bound = add(`IFCFACEOUTERBOUND(${loop},.T.)`);
        return add(`IFCFACE((${bound}))`);
      });
      const shell = add(`IFCOPENSHELL((${faces.join(",")}))`);
      return add(`IFCFACEBASEDSURFACEMODEL((${shell}))`);
    }
    const points = add(`IFCCARTESIANPOINTLIST3D((${coords.join(",")})${is4x3 ? ",$" : ""})`);
    // a face with holes is one IfcIndexedPolygonalFaceWithVoids (its outer loop, then each hole's loop); others are plain
    const faces = polygonFaces(pts, corners.map((c) => [c[0] - 1, c[1] - 1, c[2] - 1] as const)).map((f) =>
      add(
        f.holes.length
          ? `IFCINDEXEDPOLYGONALFACEWITHVOIDS((${f.outer.join(",")}),(${f.holes.map((h) => `(${h.join(",")})`).join(",")}))`
          : `IFCINDEXEDPOLYGONALFACE((${f.outer.join(",")}))`,
      ),
    );
    return add(`IFCPOLYGONALFACESET(${points},$,(${faces.join(",")}),$)`);
  };
  /** An object's pieces as one face set of `t`'s triangles (9 floats each, absolute z, the storey at `elevation`); null when none is a face. */
  const tessellate = (t: ArrayLike<number>, elevation: number, dx = 0, dy = 0, turn = 0): string | null => {
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const at = new Map<string, number>();
    const coords: string[] = [];
    const pts: Point[] = [];
    const corners: number[][] = [];
    // whole triangles only: a short tail past the last nine numbers is no triangle (its corners would read as NaN)
    for (let i = 0; i + 9 <= t.length; i += 9) {
      // about the placement's origin and turned by `turn` (so seen from its own axes), to the written precision
      const xyzs: Point[] = [];
      for (let k = 0; k < 9; k += 3) {
        const x = t[i + k] - dx;
        const y = t[i + k + 1] - dy;
        xyzs.push([real(x * cos + y * sin, true), real(y * cos - x * sin, true), real(t[i + k + 2] - elevation, true)]);
      }
      // a triangle with a coordinate that is NaN or infinite is left out whole: the file would write NaN. or Infinity. for it
      if (!xyzs.every((xyz) => xyz.every(Number.isFinite))) continue;
      const corner: number[] = [];
      for (const xyz of xyzs) {
        const p = `(${real(xyz[0])},${real(xyz[1])},${real(xyz[2])})`;
        let n = at.get(p);
        if (n === undefined) {
          coords.push(p);
          pts.push(xyz);
          n = coords.length;
          at.set(p, n);
        }
        corner.push(n);
      }
      if (corner[0] !== corner[1] && corner[1] !== corner[2] && corner[0] !== corner[2]) corners.push(corner);
    }
    if (corners.length === 0) return null;
    return faceSet(coords, corners, pts);
  };
  // the representation's type: a face set's in IFC4 and IFC4X3, a face-based surface model's in IFC2X3
  const repType = is2x3 ? "FaceBasedSurfaceModel" : "Tessellation";
  // the identity steps, as plain data for the probes (null where the TypeScript has none)
  const mapPairs = (m: Map<string, string>): [string, string][] => [...m].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const recordPairs = (o: Record<string, string>): [string, string][] => Object.keys(o).sort().map((k): [string, string] => [k, o[k]]);
  // the probe seam: built here, called once the spaces, grids and openings below are defined (see `if (probe)` before the storeys)
  const seam = (): IfcProbeApi => ({
        add,
        root,
        guidFor,
        styleOf,
        texturedStyleOf,
        texturedSet,
        faceSet,
        tessellate,
        repType,
        vwEntityOf: (id) => vwEntityOf(id) ?? null,
        vwClassOf: (id) => vwClassOf(id)?.entity ?? null,
        vwGuidOf: (id) => vwGuidOf(id) ?? null,
        keptGuid: (id) => keptGuid(id) ?? null,
        keptFieldsOf: (id, recordName) => {
          const f = keptFieldsOf(id, recordName);
          return f ? recordPairs(f) : null;
        },
        keptClassOf: (value) => keptClassOf(value as string | undefined)?.entity ?? null,
        keptClass: (id) => keptClass(id)?.entity ?? null,
        keptInTokens: (entity, tokens, kept) => {
          const t = [...tokens];
          const moved = keptInTokens(entity ?? undefined, t, kept ?? undefined);
          return { moved: moved ?? null, tokens: t };
        },
        keptWholeOf: (id) => {
          const w = keptWholeOf(id);
          return w ? { guid: w.guid, fields: recordPairs(w.fields), entity: w.kind.entity } : null;
        },
        onceKeyOf: (id) => onceKeyOf(id) ?? null,
        wholeElementOf: (id, place) => {
          const w = keptWholeOf(id);
          return w ? wholeElementOf(w, place) : null;
        },
        guidOf: (id) => guidOf(id),
        pieceState: () => ({
          wallOf: mapPairs(wallOf),
          firstOf: mapPairs(firstOf),
          byLayer: [...byLayer].map(([layer, objects]): [string, [string, number][]] => [layer, [...objects].map(([key, ms]): [string, number] => [key, ms.length])]),
        }),
        spaceCall: (fields, method, name) => {
          const s = spaceFrom({ id: "s", layerId: "l", format: 0, fields: [...fields], ring: null });
          return s[method](name) ?? null;
        },
        lineCount: () => lines.length,
        linesFrom: (base) => lines.slice(base),
        propertySets: (objectId, element, style) => {
          propertySets(objectId, element, style ?? null);
          return null;
        },
        quantity: (entity, name, value) => quantity(entity, name, value),
        layerSetOf: (name, thickness) => layerSetOf(name, thickness),
        componentSetOf: (name, layers, axis, offset) => componentSetOf(name, layers, axis, offset),
        typeFor: (key, withSet) => {
          const t = typeFor(key, () => {
            const id = add(`IFCTYPEPROBE(${stepString(key)})`);
            return { id, set: withSet ? add(`IFCMATERIALLAYERSET((),${stepString(key)},$)`) : null };
          });
          return { id: t.id, set: t.set, occurrences: [...t.occurrences] };
        },
        fieldsOf: (id) => fieldsOf(id).map((f) => ({ name: f.name, value: f.value })),
        parameterOf: (fields, names) => parameterOf(fields, names),
        commonSetOf: (objectId, element, entity) => {
          commonSetOf(objectId, element, entity);
          return null;
        },
        liningOf: (objectId) => liningOf(objectId),
        textOf: (fields, name) => textOf(fields, name),
        doorPanelOf: (objectId) => doorPanelOf(objectId),
        windowPartsOf: (objectId) => windowPartsOf(objectId),
        spaceElement: (spaceId, storeyPlace, elevation) => {
          const sp = spaces.get(spaceId);
          if (!sp) throw new Error(`IFC writer: space ${spaceId} was not gathered`);
          return spaceElement(sp, byLayer.get(sp.layerId)?.get(spaceId) ?? [], storeyPlace, elevation);
        },
        identifiedSpace: (objectId, storeyPlace) => identifiedSpace(objectOf(objectId)!, storeyPlace),
        keptSpaceElement: (objectId, shape, place) => keptSpaceElement(objectId, objectOf(objectId), shape, place),
        // (the element loop passes a named grid's layer, which always has a Map entry, so objectsOn is the same list there)
        gridElementOf: (objectId, layerId, storeyPlace) => gridElementOf(objectOf(objectId)!, objectsOn(layerId), storeyPlace),
        dimsOf: (objectId, heights, widths) => dimsOf(objectId, heights, widths),
        sizeOf: (objectId, heights, widths) => sizeOf(objectId, heights, widths),
        heightNames: (objectId, entity) => heightNames(objectId, entity),
        widthNames: (objectId, entity) => widthNames(objectId, entity),
        vwDoor: (objectId) => vwDoor(objectId),
        cutOf: (objectId) => cutOf(objectId),
        cutsIn: () => [...cutsIn],
      });
  /**
   * A Space as an IfcSpace in its storey (`storeyPlace`, at `elevation`): its body, its volume's
   * meshes or else a prism of its boundary from its floor up by its height (none at no height);
   * its records; and its quantities, planned area and coverings as property sets.
   */
  const spaceElement = (sp: Space, pieces: readonly IfcMesh[], storeyPlace: string, elevation: number): string => {
    const items: string[] = [];
    for (const m of pieces) {
      const set = tessellate(m.triangles, elevation);
      if (!set) continue;
      add(`IFCSTYLEDITEM(${set},(${styleOf(m)}),$)`);
      items.push(set);
    }
    if (!items.length) {
      const ring = ringOf(sp.id);
      const span = ring ? volumeSpan(elevation + sp.num(F.floorElevation), sp.num(F.height)) : null;
      const set = ring && span ? tessellate(prismTriangles(ring, span.bottom, span.top), elevation) : null;
      if (set) items.push(set);
    }
    const shape = items.length ? add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION(${body},'Body','${repType}',(${items.join(",")}))`)}))`) : "$";
    const place = add(`IFCLOCALPLACEMENT(${storeyPlace},${placement})`);
    const number = sp.text(F.number).trim();
    const name = nameOf(sp);
    const plugin = recordsOf(sp.id).find((r) => r.parametric)?.name ?? "Space";
    // IfcSpace: its number (or its name) as its Name, its name as its LongName, interior, its floor's height;
    // its ninth attribute is a space type in IFC4, the interior-or-exterior value in IFC2X3
    // (a floor or quantity that is not a finite number is left out, as a missing one is: rule 8, the file never says Infinity.)
    const floorHeight = sp.num(F.floorElevation);
    const floor = sp.has(F.floorElevation) && Number.isFinite(floorHeight) ? real(floorHeight) : "$";
    const kind = is2x3 ? ".INTERNAL." : ".SPACE.";
    const space = add(
      `IFCSPACE(${root(guidFor(sp.id))},${stepString(number || name || "Space")},$,${stepString(plugin)},${place},${shape},${name ? stepString(name) : "$"},.ELEMENT.,${kind},${floor})`,
    );

    const units = input.units;
    const single = (field: string, value: string): string => add(`IFCPROPERTYSINGLEVALUE(${stepString(field)},$,${value},$)`);
    const relate = (set: string): void => void add(`IFCRELDEFINESBYPROPERTIES(${root(guidFor())},$,$,(${space}),${set})`);
    const m2 = (field: string): string => real(measured(sp, field, units) / 1e6);

    // Pset_SpaceCommon: its number, and its proposed area as its net planned area (when that is finite). Rodeo's rooms
    // say nothing of being external, so IsExternal is left out rather than written as false
    const common: string[] = [];
    if (number) common.push(single("Reference", `IFCLABEL(${stepString(number)})`));
    const planned = measured(sp, F.proposedArea, units);
    if (planned > 0 && Number.isFinite(planned)) common.push(single("NetPlannedArea", `IFCAREAMEASURE(${m2(F.proposedArea)})`));
    // a property set holds at least one property, so a room with neither has no set
    if (common.length) relate(add(`IFCPROPERTYSET(${root(guidFor())},'Pset_SpaceCommon',$,(${common.join(",")}))`));

    // Qto_SpaceBaseQuantities: areas in m², volumes in m³, lengths in mm (the file's units); one with no finite value is left out
    const sized: [string, string, number][] = [
      ["IFCQUANTITYAREA", "NetFloorArea", measured(sp, F.area, units) / 1e6],
      ["IFCQUANTITYAREA", "GrossFloorArea", measured(sp, F.grossArea, units) / 1e6],
      ["IFCQUANTITYLENGTH", "NetPerimeter", sp.num(F.perimeter)],
      ["IFCQUANTITYLENGTH", "GrossPerimeter", sp.num(F.grossPerimeter)],
      ["IFCQUANTITYVOLUME", "NetVolume", measured(sp, F.volume, units) / 1e9],
      ["IFCQUANTITYVOLUME", "GrossVolume", measured(sp, F.grossVolume, units) / 1e9],
      ["IFCQUANTITYLENGTH", "Height", sp.num(F.height)],
    ];
    const quantities = sized.filter(([, , v]) => Number.isFinite(v)).map(([entity, name, v]) => quantity(entity, name, real(v)));
    if (quantities.length) relate(add(`IFCELEMENTQUANTITY(${root(guidFor())},'Qto_SpaceBaseQuantities',$,$,(${quantities.join(",")}))`));

    // Pset_SpaceCoveringRequirements: each finish that has a value; the wall finishes joined where they differ
    const walls = [...new Set([F.northFinish, F.eastFinish, F.southFinish, F.westFinish].map((f) => sp.text(f).trim()).filter(Boolean))].join(", ");
    const coverings: [string, string][] = [
      ["FloorCovering", sp.text(F.floorFinish).trim()],
      ["WallCovering", walls],
      ["CeilingCovering", sp.text(F.ceilingFinish).trim()],
      ["SkirtingBoardCovering", sp.text(F.baseFinish).trim()],
    ];
    const covered = coverings.filter(([, v]) => v).map(([field, v]) => single(field, `IFCLABEL(${stepString(v)})`));
    if (covered.length) relate(add(`IFCPROPERTYSET(${root(guidFor())},'Pset_SpaceCoveringRequirements',$,(${covered.join(",")}))`));

    propertySets(sp.id, space);
    return space;
  };

  /**
   * A plug-in object Vectorworks names an IfcSpace (its NNA_TIfcSpace record), as an IfcSpace with no body: Rodeo has no 3D
   * for it, and its own records go with it as property sets. Its place is its insertion point, turned as it is. Its
   * interior-or-exterior and predefined type are left out, which the object doesn't say.
   */
  const identifiedSpace = (o: LayerObject, storeyPlace: string): string => {
    const plugin = recordsOf(o.id).find((r) => r.parametric)?.name ?? "";
    const at = o.insertion;
    const turn = ((o.turned ?? 0) * Math.PI) / 180;
    // (an insertion or turn that is not a finite number puts the space where its storey does: rule 8)
    const origin =
      at && Number.isFinite(at.x) && Number.isFinite(at.y) && Number.isFinite(turn)
        ? add(
          `IFCAXIS2PLACEMENT3D(${add(`IFCCARTESIANPOINT((${real(at.x)},${real(at.y)},0.))`)},${add("IFCDIRECTION((0.,0.,1.))")},${add(
            `IFCDIRECTION((${real(Math.cos(turn))},${real(Math.sin(turn))},0.))`,
          )})`,
        )
      : placement;
    const place = add(`IFCLOCALPLACEMENT(${storeyPlace},${origin})`);
    // IFC2X3 makes an IfcSpace's interior-or-exterior value required, so it is .NOTDEFINED. there; IFC4's predefined type is optional
    const space = add(
      `IFCSPACE(${root(guidOf(o.id))},${stepString(o.name || plugin || "Space")},$,${plugin ? stepString(plugin) : "$"},${place},$,$,.ELEMENT.,${is2x3 ? ".NOTDEFINED." : "$"},$)`,
    );
    propertySets(o.id, space);
    return space;
  };
  /**
   * An element an IFC file brought in as an IfcSpace (its IFC record keeps the class): an IfcSpace at `place` with its body
   * `shape`, aggregated under its storey by the caller as a Space object is, and the attributes it kept in their own slots.
   * The import keeps LongName, InteriorOrExteriorSpace (IFC2X3) and ElevationWithFlooring beside the identity fields
   * (ifcIdentity.ts). IFC4 and IFC4X3 give the space a PredefinedType; IFC2X3 gives it an InteriorOrExteriorSpace, which is
   * mandatory there, so an IFC4 PredefinedType of INTERNAL or EXTERNAL is that value, as ifcopenshell maps it. A value the
   * schema has no item for is USERDEFINED in IFC4 and NOTDEFINED in IFC2X3, and the value is then the ObjectType when the
   * element has none (NOTDEFINED and USERDEFINED are never moved). CompositionType is written as ELEMENT.
   */
  const keptSpaceElement = (objectId: string, o: IfcObject | null | undefined, shape: string, place: string): string => {
    const kept = keptFieldsOf(objectId) ?? {};
    const objectName = o?.name ?? "";
    const numbered = (base: string): boolean => objectName === base || (objectName.startsWith(`${base} `) && /^\d+$/.test(objectName.slice(base.length + 1)));
    const name = kept.Name && numbered(kept.Name) ? stepString(kept.Name) : !kept.Name && numbered(kept.Class ?? "") ? "$" : stepString(objectName || "Space");
    const description = kept.Description ? stepString(kept.Description) : "$";
    const longName = kept.LongName ? stepString(kept.LongName) : "$";
    const elevation = kept.ElevationWithFlooring && Number.isFinite(Number(kept.ElevationWithFlooring)) ? real(Number(kept.ElevationWithFlooring)) : "$";
    const spaceType = SPACE_TYPES[version];
    const candidate = kept.PredefinedType || kept.InteriorOrExteriorSpace || "";
    const listed = spaceType.values.includes(candidate);
    let typeOut = kept.ObjectType;
    if (candidate && !listed && candidate !== "NOTDEFINED" && candidate !== "USERDEFINED") typeOut ??= candidate;
    const enumValue = listed ? `.${candidate}.` : is2x3 ? ".NOTDEFINED." : candidate ? ".USERDEFINED." : "$";
    const space = add(
      `IFCSPACE(${root(guidOf(objectId))},${name},${description},${typeOut ? stepString(typeOut) : "$"},${place},${shape},${longName},.ELEMENT.,${enumValue},${elevation})`,
    );
    propertySets(objectId, space);
    return space;
  };
  /**
   * A grid plug-in object (its NNA_TIfcGrid record) as an IfcGrid of its straight plan lines: each line is an axis (IfcGridAxis
   * over a two-point polyline), the ones across (not vertical) its UAxes and the vertical ones its VAxes, as Vectorworks writes a
   * rectangular grid's (its 2879 and 2015 axes on plugin.combined.13), across and vertical in the grid's own frame (its
   * insertion point and turn); a polar grid's axes are its rays and its rings (below). The axes' tags are left out: the
   * drawing gives no labels, and a label's text is not an axis. Null when the grid has a part that is neither a line, a
   * whole circle nor text, or too few axes (two of each set for a rectangular grid, one for a polar one): the grid is then
   * not written.
   */
  const isFinitePt = (p: Pt): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);
  const gridElementOf = (o: LayerObject, list: readonly LayerObject[], storeyPlace: string): string | null => {
    // its descendants on the layer (lines in a group are in the grid's group, which is its child)
    const children = new Map<string, LayerObject[]>();
    for (const c of list) if (c.parentId) children.set(c.parentId, [...(children.get(c.parentId) ?? []), c]);
    const lines: [Pt, Pt][] = [];
    const circles: { center: Pt; r: number }[] = [];
    const pending = [o.id];
    while (pending.length) {
      for (const c of children.get(pending.pop()!) ?? []) {
        const sh = c.shape;
        if (c.kind === "group") pending.push(c.id);
        // (a line or circle with a coordinate that is not a finite number is left out: rule 8, no axis says NaN or Infinity)
        else if (sh?.kind === "line" && sh.points.length === 2) {
          if (sh.points.every(isFinitePt)) lines.push([sh.points[0], sh.points[1]]);
        }
        // a polar grid's rings are whole circles; a part of a circle, or an ellipse, is a grid the writer can't give axes
        else if (sh?.kind === "arc" && sh.center && Math.abs(Math.abs(sh.sweepAngle ?? 0) - 360) < 1e-9 && Math.abs((sh.rx ?? 0) - (sh.ry ?? -1)) <= 1e-9 * Math.max(1, sh.rx ?? 0)) {
          if (isFinitePt(sh.center) && Number.isFinite(sh.rx ?? 0)) circles.push({ center: sh.center, r: sh.rx ?? 0 });
        }
        // a label's text is not an axis; anything else is a grid the writer can't give axes yet
        else if (sh?.kind !== "text") return null;
      }
    }
    // the grid's axes are its lines on its spacing (xSpace and ySpace, from the origin); a grid that draws its bounding box
    // (showBBox) has four lines off that spacing, which are the box, and Vectorworks' axes leave them out (2026-12-07:
    // plugin.combined.13's rectangular grid gives 2879 and 2015 axes, the pitch lines alone). Without a spacing, all are kept.
    const fields = recordsOf(o.id).find((r) => r.parametric)?.fields ?? [];
    const spacing = (name: string): number | null => {
      const v = fields.find((f) => f.name === name)?.value;
      return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
    };
    const onPitch = (offset: number, pitch: number | null): boolean => pitch === null || Math.abs(offset / pitch - Math.round(offset / pitch)) <= 1e-6;
    const xPitch = spacing("xSpace");
    const yPitch = spacing("ySpace");
    // the spacing runs from the grid's own insertion point, along its own turn: each line is measured in that frame (the
    // rosetta grid sits at the origin unturned, where the two frames are one)
    const at = o.insertion ?? { x: 0, y: 0 };
    const turn = ((o.turned ?? 0) * Math.PI) / 180;
    const local = (pt: Pt): Pt => {
      const dx = pt.x - at.x;
      const dy = pt.y - at.y;
      return { x: dx * Math.cos(turn) + dy * Math.sin(turn), y: -dx * Math.sin(turn) + dy * Math.cos(turn) };
    };
    // straight to within a nanometre per metre of the line, so a turned grid's rounding doesn't tip a line off its axis
    const tolerance = (p: Pt, q: Pt): number => Math.max(1, Math.hypot(q.x - p.x, q.y - p.y)) * 1e-9;
    const plugin = recordsOf(o.id).find((r) => r.parametric)?.name ?? "";
    // IFC2X3's grid ends at its WAxes; IFC4 and IFC4X3 add a predefined type, which is left out
    const tail = is2x3 ? "$" : "$,$";
    // the axes are in the storey's own frame (as the drawing gives them), so the grid's placement is the storey's
    const gridOf = (u: readonly string[], v: readonly string[]): string => {
      const gridPlace = add(`IFCLOCALPLACEMENT(${storeyPlace},${placement})`);
      const grid = add(`IFCGRID(${root(guidOf(o.id))},${stepString(o.name || plugin || "Grid")},$,${plugin ? stepString(plugin) : "$"},${gridPlace},$,(${u.join(",")}),(${v.join(",")}),${tail})`);
      propertySets(o.id, grid);
      return grid;
    };
    const axis = ([p, q]: [Pt, Pt]): string => {
      const points = [p, q].map((pt) => add(`IFCCARTESIANPOINT((${real(pt.x)},${real(pt.y)}))`));
      const curve = add(`IFCPOLYLINE((${points.join(",")}))`);
      return add(`IFCGRIDAXIS($,${curve},.T.)`);
    };
    if (circles.length) {
      // A polar grid (Grid - Polar): its U axes are its lines out from its centre on its angle step (dTheta, degrees), its
      // V axes its circles round the centre on its ring step (deltaR), as Vectorworks writes one (plugin.combined.13: 24
      // radial lines and 1007 circles; the drawing has one circle more, the bounding circle, off the ring step). The circles
      // are IfcCircle axes with SameSense false, as Vectorworks writes them. Every circle must be round the grid's
      // insertion point, else the grid is not written.
      const ringStep = spacing("deltaR");
      const angleStep = spacing("dTheta");
      if (!circles.every((c) => Math.hypot(local(c.center).x, local(c.center).y) <= 1e-6 * Math.max(1, c.r))) return null;
      const rings = circles.filter((c) => onPitch(c.r, ringStep)).sort((a, b) => a.r - b.r);
      const rays = lines
        .map((l) => {
          const [p, q] = l.map(local);
          // a ray runs from the centre: one end on it, the other away from it
          const [from, to] = Math.hypot(p.x, p.y) <= Math.hypot(q.x, q.y) ? [p, q] : [q, p];
          const length = Math.hypot(to.x, to.y);
          if (!(length > 0) || Math.hypot(from.x, from.y) > 1e-9 * Math.max(1, length)) return null;
          const degrees = (((Math.atan2(to.y, to.x) * 180) / Math.PI) % 360 + 360) % 360;
          return onPitch(degrees, angleStep) ? { line: l, degrees } : null;
        })
        .filter((r): r is { line: [Pt, Pt]; degrees: number } => r !== null)
        .sort((a, b) => a.degrees - b.degrees);
      if (!rings.length || !rays.length) return null;
      const u = rays.map((r) => {
        const centre = circles[0].center;
        const far = Math.hypot(r.line[0].x - centre.x, r.line[0].y - centre.y) > Math.hypot(r.line[1].x - centre.x, r.line[1].y - centre.y) ? r.line[0] : r.line[1];
        return axis([centre, far]);
      });
      const v = rings.map((c) => {
        const position = add(`IFCAXIS2PLACEMENT2D(${add(`IFCCARTESIANPOINT((${real(c.center.x)},${real(c.center.y)}))`)},$)`);
        return add(`IFCGRIDAXIS($,${add(`IFCCIRCLE(${position},${real(c.r)})`)},.F.)`);
      });
      return gridOf(u, v);
    }
    const across = lines.filter((l) => {
      const [p, q] = l.map(local);
      return Math.abs(p.y - q.y) <= tolerance(p, q) && Math.abs(p.x - q.x) > tolerance(p, q) && onPitch(p.y, yPitch);
    });
    const vertical = lines.filter((l) => {
      const [p, q] = l.map(local);
      return Math.abs(p.x - q.x) <= tolerance(p, q) && Math.abs(p.y - q.y) > tolerance(p, q) && onPitch(p.x, xPitch);
    });
    if (across.length < 2 || vertical.length < 2) return null;
    return gridOf(across.map(axis), vertical.map(axis));
  };
  /**
   * A layer's own grid lines (gridLinesOf) as one IfcGrid with their labels as its axes' tags: the ones running the first
   * one's way, to within 45 degrees, are its UAxes, the others its VAxes. Null when they all run one way: IFC's grid needs both.
   */
  const linesGrid = (axes: readonly GridLine[], storeyPlace: string): string | null => {
    const way = ({ points }: GridLine): Pt => ({ x: points[points.length - 1].x - points[0].x, y: points[points.length - 1].y - points[0].y });
    const first = way(axes[0]);
    const along = axes.map((a) => {
      const w = way(a);
      return Math.abs(first.x * w.y - first.y * w.x) <= Math.abs(first.x * w.x + first.y * w.y);
    });
    if (along.every((a) => a)) return null;
    const written = axes.map((a) => {
      const points = a.points.map((pt) => add(`IFCCARTESIANPOINT((${real(pt.x)},${real(pt.y)}))`));
      const curve = add(`IFCPOLYLINE((${points.join(",")}))`);
      return add(`IFCGRIDAXIS(${a.tag ? stepString(a.tag) : "$"},${curve},.T.)`);
    });
    const gridPlace = add(`IFCLOCALPLACEMENT(${storeyPlace},${placement})`);
    const u = written.filter((_, i) => along[i]);
    const v = written.filter((_, i) => !along[i]);
    return add(`IFCGRID(${root(guidFor(axes[0].id))},'Grid',$,$,${gridPlace},$,(${u.join(",")}),(${v.join(",")}),${is2x3 ? "$" : "$,$"})`);
  };
  /** a door's or window's height and width, mm, from the first of `heights` and of `widths` its parameters have; null with none */
  const dimsOf = (objectId: string, heights: readonly string[], widths: readonly string[]): { height: number; width: number } | null => {
    const fields = recordsOf(objectId).find((r) => r.parametric)?.fields ?? [];
    const pick = (names: readonly string[]): number | null => {
      for (const n of names) {
        const v = fields.find((f) => f.name === n)?.value;
        if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
      }
      return null;
    };
    const height = pick(heights);
    const width = pick(widths);
    return height !== null && width !== null ? { height, width } : null;
  };
  /** a door's or window's size as IFC's OverallHeight and OverallWidth (mm), or null with none */
  const sizeOf = (objectId: string, heights: readonly string[], widths: readonly string[]): { height: string; width: string } | null => {
    const d = dimsOf(objectId, heights, widths);
    return d ? { height: real(d.height), width: real(d.width) } : null;
  };
  /**
   * The parameters a door's or window's overall height and width are read from, in order. A Vectorworks door's Height and
   * Width are its overall size (its leaf plus the jambs: 910 by 2100 for the public door.free, whose 3D is that size), with
   * DoorWidth and DoorHeight its leaf; a door Rodeo made keeps its own order, the door's size first.
   */
  const heightNames = (objectId: string, entity: string): string[] => (entity === "IFCDOOR" ? (vwDoor(objectId) ? ["Height", "DoorHeight"] : ["DoorHeight", "Height"]) : ["Height"]);
  const widthNames = (objectId: string, entity: string): string[] => (entity === "IFCDOOR" ? (vwDoor(objectId) ? ["Width", "DoorWidth"] : ["DoorWidth", "Width"]) : ["Width"]);
  const vwDoor = (objectId: string): boolean => vwClassOf(objectId)?.entity === "IFCDOOR";
  /** the area a door or window set in a wall cuts out of it, mm² (its height times its width); null when it has no size */
  const cutOf = (objectId: string): number | null => {
    const plugin = recordsOf(objectId).find((r) => r.parametric)?.name ?? "";
    const kind = plugin ? CLASSES.find((c) => c.test.test(plugin)) : undefined;
    if (kind?.entity !== "IFCDOOR" && kind?.entity !== "IFCWINDOW") return null;
    const d = dimsOf(objectId, heightNames(objectId, kind.entity), widthNames(objectId, kind.entity));
    return d ? d.height * d.width : null;
  };
  // each wall's openings' cut-outs (mm²), for its net side area and volume: the doors and windows set in it that have a size
  const cutsIn = new Map<string, number[]>();
  for (const [insert, wall] of wallOf) {
    const a = cutOf(insert);
    if (a !== null) cutsIn.set(wall, [...(cutsIn.get(wall) ?? []), a]);
  }

  if (probe) return { text: null, lines, result: probe(seam()) };

  const layers = input.layers;
  // a layer on a story is the storey of that story's name (Vectorworks names a storey by its story, 2026-12-07) when it is
  // the only layer of that story written; a layer on no story, or one of several layers of a story (each is a storey of
  // its own here, so the story's name would be on several storeys), is a storey named for the layer, as before
  const storyNames = new Map(input.stories.map((st) => [st.index, st.name] as const));
  const storeyLayers = [...new Set([...byLayer.keys(), ...spacesOn.keys(), ...identifiedOn.keys(), ...input.gridLines.map((g) => g.layerId)])];
  const storyOf = (layerId: string): number | undefined => layers.find((l) => l.id === layerId)?.story || undefined;
  const layersOnStory = new Map<number, number>();
  for (const layerId of storeyLayers) {
    const story = storyOf(layerId);
    if (story) layersOnStory.set(story, (layersOnStory.get(story) ?? 0) + 1);
  }
  const storeys: string[] = [];
  // a storey for each layer with a body or a Space, in model order
  for (const layerId of storeyLayers) {
    const objects = byLayer.get(layerId) ?? new Map<string, IfcMesh[]>();
    const layer = layers.find((l) => l.id === layerId);
    const elevation = layer?.elevation ?? 0;
    // the storey stands at its elevation and its elements are written from there, so tools that
    // take a storey's height from its placement (rather than its Elevation) place it right too
    const storeyAxes = elevation ? add(`IFCAXIS2PLACEMENT3D(${add(`IFCCARTESIANPOINT((0.,0.,${real(elevation)}))`)},$,$)`) : placement;
    const storeyPlace = add(`IFCLOCALPLACEMENT(${buildingPlace},${storeyAxes})`);
    const story = storyOf(layerId);
    const storeyName = (story && layersOnStory.get(story) === 1 && storyNames.get(story)) || layer?.name || "Layer";
    const storey = add(`IFCBUILDINGSTOREY(${root(guidFor(layerId))},${stepString(storeyName)},$,$,${storeyPlace},$,$,.ELEMENT.,${real(elevation)})`);
    storeys.push(storey);
    // a Space is a spatial element: aggregated under its storey, not contained in it
    const rooms = (spacesOn.get(layerId) ?? []).map((sp) => spaceElement(sp, objects.get(sp.id) ?? [], storeyPlace, elevation));
    const elements: string[] = [];
    // the plug-in objects Vectorworks names as spaces (aggregated, like the Space objects) and grids (contained, like elements)
    const named = identifiedOn.get(layerId) ?? [];
    for (const o of named) if (vwEntityOf(o.id) === "IFCSPACE") rooms.push(identifiedSpace(o, storeyPlace));
    for (const o of named) {
      if (vwEntityOf(o.id) !== "IFCGRID") continue;
      const grid = gridElementOf(o, layerObjects.get(layerId) ?? [], storeyPlace);
      if (grid) elements.push(grid);
    }
    for (const g of input.gridLines) {
      if (g.layerId !== layerId) continue;
      const grid = linesGrid(g.lines, storeyPlace);
      if (grid) elements.push(grid);
    }
    const walls = new Map<string, string>();
    const inserts: string[] = [];
    // the walls and everything else first, then the doors and windows set in walls
    const order = [...objects.keys()].sort((a, b) => Number(wallOf.has(a)) - Number(wallOf.has(b)));
    // the objects of one imported element (the same GlobalId and class on this layer, as the import splits an element by
    // colour) are one element: the first of them is written, with the pieces of all of them
    const firstOfElement = new Map<string, string>();
    const copiesOf = new Map<string, string[]>();
    const copies = new Set<string>();
    for (const objectId of order) {
      const key = onceKeyOf(objectId);
      if (key === undefined) continue;
      const first = firstOfElement.get(key);
      if (first === undefined) firstOfElement.set(key, objectId);
      else {
        copiesOf.set(first, [...(copiesOf.get(first) ?? []), objectId]);
        copies.add(objectId);
      }
    }
    for (const objectId of order) {
      if (copies.has(objectId)) continue;
      const pieces = [...objects.get(objectId)!, ...(copiesOf.get(objectId) ?? []).flatMap((c) => objects.get(c) ?? [])];
      if (spaces.has(objectId)) continue;
      const insert = wallOf.has(objectId);
      const o = objectOf(objectId);
      // a wall with its component layers is written about its control line's start and turned to run along it, so its
      // AXIS2 is its left and its layers lie across it from there (the offset of its layer set is measured the same way)
      const wallInfo = o?.type === WALL_TYPE ? wallInfoOf(objectId) : null;
      const layered = wallInfo?.layers ? wallInfo : null;
      // a door or window is written about its own insertion point: its faces are given from there
      const at = insert ? o?.insertion : layered?.start;
      // and turned as its wall runs, so a door or window in a wall along Y has its own x axis along that wall
      const turn = at && insert ? ((o?.turned ?? 0) * Math.PI) / 180 : layered ? Math.atan2(layered.end.y - layered.start.y, layered.end.x - layered.start.x) : 0;
      const items: string[] = [];
      for (const m of pieces) {
        const picture = m.texture > 0 ? pictures.get(m.texture) : undefined;
        if (picture && m.uvs) {
          const { style, blob } = texturedStyleOf(m, picture);
          const textured = texturedSet(m, elevation, at?.x ?? 0, at?.y ?? 0, turn, blob);
          if (textured) {
            add(`IFCSTYLEDITEM(${textured},(${style}),$)`);
            items.push(textured);
            continue;
          }
        }
        const set = tessellate(m.triangles, elevation, at?.x ?? 0, at?.y ?? 0, turn);
        if (!set) continue;
        add(`IFCSTYLEDITEM(${set},(${styleOf(m)}),$)`);
        items.push(set);
      }
      if (items.length === 0) continue;
      // a roof is an IfcRoof with no shape of its own, and each of its faces (one mesh piece of Rodeo's roof) an IfcSlab of
      // PredefinedType ROOF aggregated under it, as Vectorworks' own IFC writes a roof (building.roof.two_edges, 2026-12-07)
      const plugin = recordsOf(objectId).find((r) => r.parametric)?.name ?? "";
      // a slab of Rodeo's with no plug-in name is an IfcSlab too (CLASSES[2]), so its slab type fits it; an element brought in
      // from an IFC is the class it kept, when the writer writes that class
      const fromVw = vwClassOf(objectId);
      const kind = o?.type === WALL_TYPE ? CLASSES[1] : fromVw ?? (plugin ? CLASSES.find((c) => c.test.test(plugin)) : slabInfoOf(objectId) ? CLASSES[2] : keptClass(objectId));
      const roofFaces = !insert && kind?.entity === "IFCROOF";
      const shape = roofFaces ? "$" : add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION(${body},'Body','${repType}',(${items.join(",")}))`)}))`);
      // a placed wall, door or window gives its Z axis too, and a layered wall its direction to 12 places (4 would move a
      // 4 m wall's far end by 0.2 mm); IFC wants an axis and a reference direction both or neither, and a door's or
      // window's placement had only the direction, which ifcopenshell's rule refuses (2026-12-07)
      const origin = at
        ? add(
            `IFCAXIS2PLACEMENT3D(${add(`IFCCARTESIANPOINT((${real(at.x)},${real(at.y)},0.))`)},${add("IFCDIRECTION((0.,0.,1.))")},${add(
              layered ? `IFCDIRECTION((${unitReal(Math.cos(turn))},${unitReal(Math.sin(turn))},0.))` : `IFCDIRECTION((${real(Math.cos(turn))},${real(Math.sin(turn))},0.))`,
            )})`,
          )
        : placement;
      const place = add(`IFCLOCALPLACEMENT(${storeyPlace},${origin})`);
      // an element an IFC file brought in as an IfcSpace is one, aggregated under its storey as a Space object is (not contained)
      if ((keptFieldsOf(objectId)?.Class ?? "").toUpperCase() === "IFCSPACE") {
        rooms.push(keptSpaceElement(objectId, o, shape, place));
        continue;
      }
      // a wall or slab of Rodeo's own carries a material layer set of its thickness (see layerUsageOf)
      const slabInfo = slabInfoOf(objectId);
      // a slab's component layers run down from its top, which its meshes give when they are flat; a slab with layers but
      // no flat top keeps its one layer, as before
      const slabTop = slabInfo?.layers ? flatTopOf(pieces, slabInfo.thickness, elevation) : null;
      const built = wallInfo
        ? wallInfo.layers
          ? componentSetOf(wallInfo.style ?? "Wall", wallInfo.layers, "AXIS2", wallInfo.layers[0].start)
          : layerSetOf(wallInfo.style ?? "Wall", wallInfo.thickness)
        : slabInfo
          ? slabInfo.layers && slabTop !== null
            ? componentSetOf(slabInfo.style ?? "Slab", slabInfo.layers, "AXIS3", slabTop)
            : layerSetOf(slabInfo.style ?? "Slab", slabInfo.thickness)
          : null;
      const usage = built?.usage ?? null;
      // a door's or window's OverallHeight and OverallWidth come after its Tag, from its own parameters
      const size = kind?.entity === "IFCDOOR" || kind?.entity === "IFCWINDOW" ? sizeOf(objectId, heightNames(objectId, kind.entity), widthNames(objectId, kind.entity)) : null;
      // a railing Vectorworks wrote is a handrail (its handrails and grab bars, seen on plugin.combined.11 and .12); the others are not typed
      const railingType = fromVw?.entity === "IFCRAILING" ? `,.${/handrail|grab bar/i.test(plugin) ? "HANDRAIL" : "NOTDEFINED"}.` : null;
      const rest = railingType ?? (kind ? (is2x3 ? kind.tail2x3 : kind.tail) : "");
      // IFC2X3 writes a wall with its layers as an IfcWallStandardCase, which needs a layer set usage (a rule of its schema)
      const entity = is2x3 && usage && kind?.entity === "IFCWALL" && wallInfo ? "IFCWALLSTANDARDCASE" : is2x3 ? (kind?.entity2x3 ?? kind?.entity) : kind?.entity;
      // the attributes after Tag, one token each: the class's tail, or a proxy's one attribute (PredefinedType in IFC4)
      const tokens = (entity ? rest : ",$").split(",").slice(1);
      if (size) {
        tokens[0] = `${size.height}`;
        tokens[1] = `${size.width}`;
      }
      // what an imported element kept (ifcIdentity.ts): its PredefinedType goes in the written class's own slot when that class
      // has the enumeration and the value is one of its items; otherwise the element is USERDEFINED, and its PredefinedType
      // is its ObjectType when it has none (IFC2X3 has no PredefinedType on most classes, and USERDEFINED needs an ObjectType)
      const kept = keptFieldsOf(objectId);
      const moved = keptInTokens(entity, tokens, kept);
      const typeOut = kept?.ObjectType ?? moved;
      const tail = tokens.length ? `,${tokens.join(",")}` : "";
      // the element's name as the file gave it, when Rodeo's object still has it: a repeated name is numbered by the drawing
      // ("Door 2") and a renamed object keeps its new name; a file's empty name (the object carries its class) is written as $,
      // except for a proxy, whose schema (ifcopenshell's validator) wants a name, so it keeps the class name
      const objectName = o?.name ?? "";
      const numbered = (base: string): boolean => objectName === base || (objectName.startsWith(`${base} `) && /^\d+$/.test(objectName.slice(base.length + 1)));
      const name =
        kept?.Name && numbered(kept.Name)
          ? stepString(kept.Name)
          : kept && !kept.Name && entity && kept.Class && numbered(kept.Class)
            ? "$"
            : stepString(o?.name || plugin || o?.typeName || "Object");
      const description = kept?.Description ? stepString(kept.Description) : "$";
      const type = plugin ? stepString(plugin) : typeOut ? stepString(typeOut) : "$";
      const tag = (kind?.entity === "IFCDOOR" || kind?.entity === "IFCWINDOW" ? tagOf(objectId) : null) ?? kept?.Tag ?? null;
      const head = `${root(guidOf(objectId))},${name},${description},${type},${place},${shape},${tag ? stepString(tag) : "$"}`;
      const element = add(entity ? `${entity}(${head}${tail})` : `IFCBUILDINGELEMENTPROXY(${head}${tail})`);
      // a wall's or slab's style name as the Reference of its Pset_WallCommon or Pset_SlabCommon, where Rodeo keeps a style (the
      // named style files, 2026-12-07); its other values (IsExternal, LoadBearing, ...) are not kept, so they are left out
      const styleName = wallInfo ? wallInfo.style : slabInfo ? slabInfo.style : null;
      // a set of that name the object keeps takes the style as its Reference (propertySets), so only a wall or slab without one gets its own
      const styleSet = wallInfo ? "Pset_WallCommon" : "Pset_SlabCommon";
      const keptSet = recordsOf(objectId).some((r) => r.name === styleSet);
      if (styleName && !keptSet) {
        const reference = add(`IFCPROPERTYSINGLEVALUE('Reference',$,IFCIDENTIFIER(${stepString(styleName)}),$)`);
        const set = add(`IFCPROPERTYSET(${root(guidFor())},'${wallInfo ? "Pset_WallCommon" : "Pset_SlabCommon"}',$,(${reference}))`);
        add(`IFCRELDEFINESBYPROPERTIES(${root(guidFor())},$,$,(${element}),${set})`);
      }
      if (roofFaces) {
        // each face is an IfcSlab of the roof's placement (not contained in the storey: the roof is), aggregated under the roof
        const slabs = items.map((set) => {
          const faceShape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION(${body},'Body','${repType}',(${set}))`)}))`);
          const facePlace = add(`IFCLOCALPLACEMENT(${place},${placement})`);
          return add(`IFCSLAB(${root(guidFor())},$,$,$,${facePlace},${faceShape},$,.ROOF.)`);
        });
        add(`IFCRELAGGREGATES(${root(guidFor())},$,$,${element},(${slabs.join(",")}))`);
      }
      propertySets(objectId, element, styleName ? { set: wallInfo ? "Pset_WallCommon" : "Pset_SlabCommon", name: styleName } : null);
      if (kind?.entity === "IFCDOOR" || kind?.entity === "IFCWINDOW") commonSetOf(objectId, element, kind.entity);
      if (usage) add(`IFCRELASSOCIATESMATERIAL(${root(guidFor())},$,$,(${element}),${usage})`);
      // its type: a wall's or slab's build-up (whose layer set the type takes), or a door's, window's, column's or beam's
      // definition (its parameters, so each set of different ones is its own type). Other kinds have none.
      const parameters = fieldsOf(objectId);
      const dims = kind?.entity === "IFCDOOR" || kind?.entity === "IFCWINDOW" ? dimsOf(objectId, heightNames(objectId, kind.entity), widthNames(objectId, kind.entity)) : null;
      const typeKey = wallInfo
        ? `wall:${wallInfo.style ?? "Wall"}/${wallInfo.thickness}${wallInfo.layers ? `/${layersKey(wallInfo.layers)}` : ""}`
        : slabInfo
          ? `slab:${slabInfo.style ?? "Slab"}/${slabInfo.thickness}${slabInfo.layers && slabTop !== null ? `/${layersKey(slabInfo.layers)}` : ""}`
          : plugin && kind && ["IFCDOOR", "IFCWINDOW", "IFCCOLUMN", "IFCBEAM"].includes(kind.entity)
            ? `${kind.entity}:${JSON.stringify(parameters)}`
            : null;
      if (typeKey) {
        const typeName = wallInfo ? (wallInfo.style ?? "Wall") : slabInfo ? (slabInfo.style ?? "Slab") : dims ? `${plugin} ${real(dims.width, true)} x ${real(dims.height, true)}` : plugin;
        const entry = typeFor(typeKey, () => {
          // the root and name, then the description, applicable occurrence, property sets, representation maps and tag ($)
          const attrsWith = (propertySets: string) => `${root(guidFor())},${stepString(typeName)},$,$,${propertySets},$,$`;
          const attrs = attrsWith("$");
          const el = plugin ? stepString(plugin) : "$";
          if (wallInfo) return { id: add(`IFCWALLTYPE(${attrs},$,.STANDARD.)`), set: built ? built.set : null };
          if (slabInfo) return { id: add(`IFCSLABTYPE(${attrs},$,.NOTDEFINED.)`), set: built ? built.set : null };
          if (kind?.entity === "IFCDOOR") {
            // IFC2X3 has no door type: its door style takes the operation (and a construction Rodeo doesn't keep)
            // the lining and the panel are the type's own property sets: they go in the type's HasPropertySets
            const lining = liningOf(objectId);
            const panel = doorPanelOf(objectId);
            const own = [lining, panel?.panel].filter((x): x is string => !!x);
            const sets = own.length ? `(${own.join(",")})` : "$";
            const operation = panel ? `.${panel.operation}.` : ".NOTDEFINED.";
            const door = is2x3 ? add(`IFCDOORSTYLE(${attrsWith(sets)},${operation},.NOTDEFINED.,.T.,.T.)`) : add(`IFCDOORTYPE(${attrsWith(sets)},${el},.DOOR.,${operation},$,$)`);
            return { id: door, set: null };
          }
          if (kind?.entity === "IFCWINDOW") {
            // IFC2X3 has no window type either: a window style, its construction then its operation (the partitioning)
            const parts = windowPartsOf(objectId);
            const sets = parts.sets.length ? `(${parts.sets.join(",")})` : "$";
            const partitioning = parts.partitioning ? `.${parts.partitioning}.` : ".NOTDEFINED.";
            return { id: is2x3 ? add(`IFCWINDOWSTYLE(${attrsWith(sets)},.NOTDEFINED.,${partitioning},.T.,.T.)`) : add(`IFCWINDOWTYPE(${attrsWith(sets)},${el},.WINDOW.,${partitioning},$,$)`), set: null };
          }
          const columnOrBeam = kind?.entity === "IFCCOLUMN" ? "IFCCOLUMNTYPE" : "IFCBEAMTYPE";
          return { id: add(`${columnOrBeam}(${attrs},${el},.NOTDEFINED.)`), set: null };
        });
        entry.occurrences.push(element);
      }
      // a wall whose geometry is not finite gets no quantities (rule 8: none is written as NaN or Infinity)
      if (wallInfo && [wallInfo.start.x, wallInfo.start.y, wallInfo.end.x, wallInfo.end.y, wallInfo.top, wallInfo.bottom, wallInfo.thickness].every(Number.isFinite)) {
        // a wall's quantities (Qto_WallBaseQuantities): its length, thickness and height in mm, its footprint and side
        // areas and its volume in m² and m³. The gross ones are the whole wall; the net side area and volume take out the
        // cut-outs of the doors and windows set in it (their height times width, and through its thickness)
        const len = Math.hypot(wallInfo.end.x - wallInfo.start.x, wallInfo.end.y - wallInfo.start.y);
        const high = wallInfo.top - wallInfo.bottom;
        const thick = wallInfo.thickness;
        const cut = (cutsIn.get(objectId) ?? []).reduce((n, a) => n + a, 0);
        const netSide = Math.max(0, len * high - cut);
        const qs = [
          quantity("IFCQUANTITYLENGTH", "Length", real(len)),
          quantity("IFCQUANTITYLENGTH", "Width", real(thick)),
          quantity("IFCQUANTITYLENGTH", "Height", real(high)),
          quantity("IFCQUANTITYAREA", "GrossFootprintArea", real((len * thick) / 1e6)),
          quantity("IFCQUANTITYAREA", "GrossSideArea", real((len * high) / 1e6)),
          quantity("IFCQUANTITYVOLUME", "GrossVolume", real((len * high * thick) / 1e9)),
          quantity("IFCQUANTITYAREA", "NetSideArea", real(netSide / 1e6)),
          quantity("IFCQUANTITYVOLUME", "NetVolume", real((netSide * thick) / 1e9)),
        ];
        const set = add(`IFCELEMENTQUANTITY(${root(guidFor())},'Qto_WallBaseQuantities',$,$,(${qs.join(",")}))`);
        add(`IFCRELDEFINESBYPROPERTIES(${root(guidFor())},$,$,(${element}),${set})`);
      }
      // a slab's, a column's or a beam's quantities, measured from its triangles (ifcQuantities.ts); a slab's depth is its
      // thickness. A column and a beam have no cross-section of their own in Rodeo, so none is written for them.
      if (slabInfo || kind?.entity === "IFCCOLUMN" || kind?.entity === "IFCBEAM") {
        const m = measureTriangles(pieces.map((p) => p.triangles));
        // Qto_SlabBaseQuantities (the IFC4 and IFC4X3 templates): Width is the slab's thickness, Length and Depth the
        // two sides of its footprint, given only for a rectangular slab (its top filling its box)
        const rectangular = m.top > 0 && Math.abs(m.top - m.x * m.y) <= 1e-3 * m.x * m.y;
        const qs = slabInfo
          ? [
              quantity("IFCQUANTITYLENGTH", "Width", real(Number.isFinite(slabInfo.thickness) && slabInfo.thickness > 0 ? slabInfo.thickness : m.z)),
              ...(rectangular ? [quantity("IFCQUANTITYLENGTH", "Length", real(Math.max(m.x, m.y))), quantity("IFCQUANTITYLENGTH", "Depth", real(Math.min(m.x, m.y)))] : []),
              quantity("IFCQUANTITYLENGTH", "Perimeter", real(m.perimeter)),
              quantity("IFCQUANTITYAREA", "GrossArea", real(m.top / 1e6)),
              quantity("IFCQUANTITYAREA", "NetArea", real(m.top / 1e6)),
              quantity("IFCQUANTITYVOLUME", "GrossVolume", real(m.volume / 1e9)),
              quantity("IFCQUANTITYVOLUME", "NetVolume", real(m.volume / 1e9)),
            ]
          : [
              quantity("IFCQUANTITYLENGTH", "Length", real(Math.max(m.x, m.y, m.z))),
              // the whole surface, end caps and all: GrossSurfaceArea (OuterSurfaceArea leaves the caps out)
              quantity("IFCQUANTITYAREA", "GrossSurfaceArea", real(m.area / 1e6)),
              quantity("IFCQUANTITYVOLUME", "GrossVolume", real(m.volume / 1e9)),
              quantity("IFCQUANTITYVOLUME", "NetVolume", real(m.volume / 1e9)),
            ];
        const setName = slabInfo ? "Qto_SlabBaseQuantities" : kind?.entity === "IFCCOLUMN" ? "Qto_ColumnBaseQuantities" : "Qto_BeamBaseQuantities";
        const set = add(`IFCELEMENTQUANTITY(${root(guidFor())},'${setName}',$,$,(${qs.join(",")}))`);
        add(`IFCRELDEFINESBYPROPERTIES(${root(guidFor())},$,$,(${element}),${set})`);
      }
      // a door's or window's size as its own quantities: its width and height from its parameters, and its area; none when it has no size
      if (dims) {
        const doorOrWindow = kind?.entity === "IFCDOOR" ? "Qto_DoorBaseQuantities" : "Qto_WindowBaseQuantities";
        const qs = [
          quantity("IFCQUANTITYLENGTH", "Width", real(dims.width)),
          quantity("IFCQUANTITYLENGTH", "Height", real(dims.height)),
          quantity("IFCQUANTITYLENGTH", "Perimeter", real(2 * (dims.width + dims.height))),
          quantity("IFCQUANTITYAREA", "Area", real((dims.width * dims.height) / 1e6)),
        ];
        const set = add(`IFCELEMENTQUANTITY(${root(guidFor())},'${doorOrWindow}',$,$,(${qs.join(",")}))`);
        add(`IFCRELDEFINESBYPROPERTIES(${root(guidFor())},$,$,(${element}),${set})`);
      }
      if (insert) {
        // set in its wall: an opening of the wall (its faces already have the hole, so the opening has no shape of its own) that the door or window fills
        const wall = walls.get(wallOf.get(objectId)!);
        if (wall) {
          // the opening has a placement of its own: IFC2X3 lets a local placement place one product only (PlacesObject is 1:1)
          const openingPlace = add(`IFCLOCALPLACEMENT(${storeyPlace},${origin})`);
          const opening = add(`IFCOPENINGELEMENT(${root(guidFor())},${name},$,$,${openingPlace},$,$${is2x3 ? "" : ",.OPENING."})`);
          add(`IFCRELVOIDSELEMENT(${root(guidFor())},$,$,${wall},${opening})`);
          add(`IFCRELFILLSELEMENT(${root(guidFor())},$,$,${opening},${element})`);
          inserts.push(opening);
        }
      } else walls.set(objectId, element);
      // a part of an imported whole is aggregated under that whole (written once, below), not contained in the storey
      const whole = insert ? undefined : keptWholeOf(objectId);
      if (whole) {
        const group = wholeParts.get(whole.guid) ?? { ...whole, parts: [] };
        group.parts.push({ element, storey, storeyPlace, elevation });
        wholeParts.set(whole.guid, group);
      } else elements.push(element);
    }
    // the openings are in the storey too, with what they hold; IFC4X3's rule forbids an opening a spatial structure
    // contains (ifcopenshell's EXPRESS rules, 2026-12-07), so there they are only voided and filled
    if (!is4x3) for (const insert of inserts) elements.push(insert);
    if (elements.length) add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${root(guidFor())},$,$,(${elements.join(",")}),${storey})`);
    if (rooms.length) add(`IFCRELAGGREGATES(${root(guidFor())},$,$,${storey},(${rooms.join(",")}))`);
  }
  if (storeys.length) add(`IFCRELAGGREGATES(${root(guidFor())},$,$,${building},(${storeys.join(",")}))`);
  // each whole an imported element's parts are aggregated under is written once, with no shape of its own, placed in the
  // storey of its lowest part (the first of them at the lowest elevation) and contained there; its parts are aggregated under
  // it and not contained in any storey, as a Rodeo roof's face slabs are not. A whole with parts on several storeys is still
  // written once, on the lowest (none of the public files has one: the census, 2026-12-08)
  for (const group of wholeParts.values()) {
    const home = group.parts.reduce((low, p) => (p.elevation < low.elevation ? p : low));
    const place = add(`IFCLOCALPLACEMENT(${home.storeyPlace},${placement})`);
    const element = wholeElementOf(group, place);
    add(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${root(guidFor())},$,$,(${element}),${home.storey})`);
    add(`IFCRELAGGREGATES(${root(guidFor())},$,$,${element},(${group.parts.map((p) => p.element).join(",")}))`);
  }
  // each type's occurrences, and the layer set a wall's or slab's type takes
  for (const t of typed.values()) {
    if (t.occurrences.length) add(`IFCRELDEFINESBYTYPE(${root(guidFor())},$,$,(${t.occurrences.join(",")}),${t.id})`);
    if (t.set) add(`IFCRELASSOCIATESMATERIAL(${root(guidFor())},$,$,(${t.id}),${t.set})`);
  }

  text.line("ENDSEC;");
  text.line("END-ISO-10303-21;");
  return { text: text.done(), lines, result: undefined };
}
