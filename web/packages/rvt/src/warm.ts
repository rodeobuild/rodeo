// rvt.wasm's warm-up (format's WasmSlot.warmWith, see "First calls" in format/src/wasm.ts): two made-up Revit files'
// streams, a family (PartAtom, a plain Atom with a category, a parameter and a type) and a project (ProjectInformation,
// a zipped Atom), each with BasicFileInfo's release lines, a TransmissionData link and a one-pixel RevitPreview4.0, read
// by operation 41 as readRevit reads a file; and a made-up building read (one wall, one room) built by operation 70 as
// revitBuilding builds one. Its answers are dropped; what matters is that the module's code for each runs once (both
// branches: the zip's inflate too), so a program that warms the module (the editor, while a picker is open or a .rvt is
// dragged in) finds it compiled. Made up here, from no file.

import { revitFileOf, type RevitStreams } from "./rvt.ts";
import { revitBuilding, revitBuildingArgs } from "./rvtBuilding.ts";
import type { RvtRead } from "./rvtModel.ts";
import { wasm } from "./wasm.ts";

export { wasm };

const utf16 = (s: string): number[] => [...s].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]);
const u32 = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, n >>> 24];
/** A u32-counted UTF-16 string, as BasicFileInfo's counted strings are */
const counted = (s: string): number[] => [...u32(s.length), ...utf16(s)];
const bytes = (list: readonly number[]): Uint8Array => Uint8Array.from(list);

/** BasicFileInfo: the stream version, ten zero bytes, the release and build, then the "Key: value" lines. */
const BASIC = bytes([
  ...u32(14),
  ...new Array<number>(10).fill(0),
  ...counted("2024"),
  ...counted("20230308_1635(x64)"),
  ...utf16("\r\nWorksharing: Not enabled\r\nLocale when saved: ENU\r\n"),
]);

/** TransmissionData: a u32 character count, then the XML in UTF-16 (one link). */
const TRANSMISSION_XML =
  '<?xml version="1.0"?><TransmissionData><ExternalFileReference><ExternalFileReferenceType>Revit Link</ExternalFileReferenceType><LastSavedPath>C:\\Warm\\Model.rvt</LastSavedPath><LastSavedLoadState>Loaded</LastSavedLoadState></ExternalFileReference></TransmissionData>';
const TRANSMISSION = bytes([...u32(TRANSMISSION_XML.length), ...utf16(TRANSMISSION_XML)]);

/** RevitPreview4.0: a one-pixel PNG (the module cuts it at its IEND chunk). */
const PREVIEW = bytes([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 223, 192, 240, 31, 0, 6, 128, 2, 127, 16, 76, 27, 225, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);

/** A family's PartAtom: the Atom plain, with the category, a feature's parameter and a type. */
const PART_ATOM = new TextEncoder().encode(
  '<?xml version="1.0"?><entry xmlns="http://www.w3.org/2005/Atom"><title>Warm family</title><updated>2024-03-01T10:00:00Z</updated><category scheme="adsk:revit:grouping" term="Furniture"/><A:features xmlns:A="urn:schemas-autodesk-com:partatom"><A:feature><A:group><A:title>Identity Data</A:title><Comments displayName="Comments">Warm</Comments></A:group></A:feature></A:features><A:family><A:part><title>Warm type</title><Width displayName="Width" units="mm">762</Width></A:part></A:family></entry>',
);

/** A project's ProjectInformation: a zip of one Atom entry, deflated (its name is a temporary path, passed over). */
const PROJECT_INFO = bytes([
  80, 75, 3, 4, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 221, 0, 0, 0, 85, 1, 0, 0, 11, 0, 0, 0, 80, 82, 79, 74, 69, 67, 84, 46, 120, 109, 108, 77, 144, 77, 79, 195, 48, 12, 134, 255, 74, 148, 123, 155, 180, 131, 75, 228, 102, 170, 196, 133, 11, 226, 128, 132, 196, 5, 89, 173, 217, 58, 154, 38, 74, 92, 186, 254, 123, 148, 117, 131, 73, 62, 188, 254, 124, 108, 195, 254, 236, 70, 241, 67, 49, 13, 126, 106, 100, 85, 106, 185, 183, 64, 19, 199, 85, 156, 221, 56, 165, 70, 30, 153, 131, 81, 106, 89, 150, 114, 217, 149, 62, 30, 84, 173, 245, 163, 106, 217, 59, 105, 129, 7, 30, 201, 190, 99, 116, 34, 68, 127, 162, 142, 65, 109, 49, 152, 67, 143, 76, 189, 173, 117, 253, 80, 232, 93, 161, 171, 183, 74, 27, 157, 237, 3, 212, 45, 11, 173, 249, 34, 228, 57, 82, 218, 136, 166, 109, 228, 28, 39, 147, 186, 35, 57, 76, 5, 206, 236, 123, 74, 223, 69, 231, 157, 9, 24, 25, 55, 242, 95, 95, 150, 135, 232, 231, 144, 197, 198, 126, 238, 105, 226, 129, 87, 241, 132, 140, 160, 110, 97, 120, 221, 86, 252, 124, 65, 71, 162, 31, 82, 24, 113, 205, 186, 145, 215, 140, 200, 158, 188, 220, 3, 234, 190, 218, 230, 41, 87, 138, 186, 67, 255, 235, 100, 65, 93, 30, 103, 127, 1,
]);

/** The made-up families' and projects' streams: what readRevit reads of each. */
export const WARM_FAMILY: RevitStreams = { basic: BASIC, partAtom: PART_ATOM, projectInfo: null, transmission: TRANSMISSION, preview: PREVIEW };
export const WARM_PROJECT: RevitStreams = { basic: BASIC, partAtom: null, projectInfo: PROJECT_INFO, transmission: TRANSMISSION, preview: PREVIEW };

/** A glTF 2.0 holding only its JSON, padded with spaces to four bytes (the made-up read's body is its extrusion, not the glTF). */
function glbOf(json: string): Uint8Array {
  const text = new TextEncoder().encode(json);
  const padded = text.length + ((4 - (text.length % 4)) % 4);
  const out = new Uint8Array(20 + padded).fill(0x20);
  const view = new DataView(out.buffer);
  out.set([0x67, 0x6c, 0x54, 0x46], 0); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, padded, true);
  out.set([0x4a, 0x53, 0x4f, 0x4e], 16); // "JSON"
  out.set(text, 20);
  return out;
}

/**
 * A made-up Revit read for op 70's warm-up: one wall (its extrusion, its storey, its material layers) and one room, so the
 * module's building code for walls and rooms runs once. Made up here, from no file.
 */
export const WARM_READ = {
  model: {
    project_name: "Warm",
    entities: [
      {
        kind: "BuildingElement",
        name: "Basic Wall: Warm",
        ifc_type: "IfcWall",
        predefined_type: null,
        location_feet: [0, 0, 0],
        rotation_radians: 0,
        extrusion: { width_feet: 0.5, depth_feet: 0.5, height_feet: 10, profile_override: null },
        host_element_index: null,
        storey_index: 0,
        material_index: 0,
        material_layer_set_index: 0,
        solid_shape: null,
        representation_map_index: null,
        type_guid: null,
      },
      { kind: "Room", name: "Room", tag: "", outline_feet: [[0, 0], [10, 0], [10, 10], [0, 10]], location_feet: [5, 5, 0], property_set: { name: "Room", properties: [] } },
    ],
    building_storeys: [{ name: "Level 1", elevation_feet: 0 }],
    materials: [{ name: "Material 0", color_packed: 0xffffff, transparency: null }],
    material_layer_sets: [{ name: "Set", layers: [{ material_index: 0, thickness_feet: 0.5 }] }],
  },
  diagnostics: {},
  glb: glbOf('{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[]}],"nodes":[]}'),
} as unknown as RvtRead;

/** The module's warm-up calls: readRevit's operation 41 on each made-up file, as the program hands it the streams. */
/** readRevit's operation 41 input for a file's streams, as rust/src/file.rs reads it: [name, the five streams]. */
export const revitInputOf = (s: RevitStreams, name: string): unknown[] => [name, s.basic, s.partAtom, s.projectInfo, s.transmission, s.preview];

// One warmWith call holds every warm-up op: it keeps only the last registration (WasmSlot.warmWith).
wasm.warmWith(
  () => [
    [41, revitInputOf(WARM_FAMILY, "Warm.rfa")],
    [41, revitInputOf(WARM_PROJECT, "Warm.rvt")],
    [70, revitBuildingArgs(WARM_READ, "Warm.rvt")],
  ],
  () => {
    revitFileOf(WARM_FAMILY, "Warm.rfa");
    revitFileOf(WARM_PROJECT, "Warm.rvt");
    revitBuilding(WARM_READ, "Warm.rvt");
  },
);
