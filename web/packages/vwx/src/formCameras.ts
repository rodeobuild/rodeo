// A Renderworks camera made in Rodeo, as Vectorworks keeps one.
//
// Rodeo's own format for a camera has the 15 parameters it reads and writes (viewObjects.ts). Vectorworks opens it, then
// shows a camera of parameters it never had, and makes others of them once it is edited. Its own has 64, the same ones in
// the same order in the files of 2021, 2022, 2024 and 2025 here; two of those, demo drawings that come with Vectorworks,
// have a camera placed in them, which says what each holds. So Rodeo's are saved as those: the parameters Vectorworks has
// besides at what a new one has there, those that follow from the view worked out from it, and beside the drawing the 3D
// locus at the eye and the camera's name.
//
// A camera saved so is read back as one from Vectorworks is, by the names of its parameters; the locus and the name, which
// Rodeo doesn't draw, are taken off it again (restoreCameras).

import { builtinTemplates } from "./builtins.ts";
import { f64, setU16, u16 } from "./bytes.ts";
import { LOCUS3D, LOCUS3D_LENGTH, PLUGIN_MATRIX, writeGeometry } from "./encode.ts";
import { guidFrom, maker } from "./formParts.ts";
import { all, allOurs, drawnHere } from "./formOpenings.ts";
import { type Form, type FormNode, readForm, typeOf, writeForm } from "./formTree.ts";
import { node as nodeOf, record } from "./formWalls.ts";
import { CAMERA_PLUGIN } from "./model.ts";
import { listed } from "./openingFields.ts";
import { encodePluginFormat, encodeRecord, type FormatDef, readFormat, readValues, RECORD, RECORD_FORMAT, recordFormat } from "./params.ts";
import type { RecordValue } from "./types.ts";
import { cameraFields } from "./viewObjects.ts";

const NAME = 0x1a;
const GUID = 0x38;
const CLASS = 0x20;
const CLASS_END = 0x26;
const LOOK = 0x50;
const LOOK_END = 0x62;
const LAYER = 31;
const PLUGIN = 86;
const TEXT = 10;

/** The number of its plug-in, and that it stands in no wall and is no path; of the files from 2023 on. */
const NUMBER = 0x152;
const PLACED = 0x154;
const CAMERA_NUMBER = 0x1cc;
const NUMBERED = 2023;
/** The first year here with a camera format. */
const OLDEST = 2021;

/** the name's height on paper, in millimetres: 10 points */
const LABEL = (10 * 25.4) / 72;

/** A camera's parameters, with what the format's own record has for a new one. */
const FIELDS = listed(
  "CameraZPos|7|1524;LookToZPos|7|1524;Projection|8|Perspective;RenderMode|8|UseCurrentMode;Aspect|8|1.33(4:3);AspectCustom|3|1.33;" +
    "FilmSize|8|35mm;FocalLength|14|31mm;ViewAngle|20|65;DPI|1|72;PixelSize|14|800 x 600;Zoom|1|100;Tilt|3|0;Name|4|Camera;" +
    "DisplayOption|8|2D+Name;AutoUpdate|2|1;AutoCentre|2|0;LineLength|7|0;__LookToXPos|10|0;__LookToYPos|11|0;__ViewAngle2|3|70;" +
    "ControlPoint01X|10|10;ControlPoint01Y|11|10;ControlPoint02X|10|20;ControlPoint02Y|11|0;__DialogPos|4|40/40;__DialogCalled|2|0;" +
    "__NewObject|2|1;__PrevName|4|;__DoubleClick|2|0;__Version|3|0;__Point3DCameraX|3|0;__Point3DCameraY|3|0;__Point3DCameraZ|3|0;" +
    "__Point3DLookToX|3|0;__Point3DLookToY|3|0;__Point3DLookToZ|3|0;DepthOfField|2|0;FocusDistance|7|3048;FStop|8|8.0;FStopCustom|3|8;" +
    "Exposure|2|0;ISO|8|200;ShutterSpeed|8|0.033;ShutterSpeedCustom|3|0.033;VignettingIntensity|3|0;VignettingOffset|3|0;" +
    "ChromaticAberration|3|0;BokehShapeBlades|8|Circle;__BokehBias|3|-0.1;Bloom|3|0;__Active|2|0;__CameraCorner_TopLeft_X|3|0;" +
    "__CameraCorner_TopLeft_Y|3|0;__CameraCorner_TopLeft_Z|3|0;__CameraCorner_BottomRight_X|3|0;__CameraCorner_BottomRight_Y|3|0;" +
    "__CameraCorner_BottomRight_Z|3|0;__CameraViewRect_Top|3|0;__CameraViewRect_Bottom|3|0;__CameraViewRect_Left|3|0;" +
    "__CameraViewRect_Right|3|0;__CameraSelectedViewPane|1|0;__CameraActiveOnSelectedPane|2|0",
);

type Values = ReadonlyMap<string, RecordValue>;
const number = (v: Values, name: string): number => {
  const n = v.get(name);
  return typeof n === "number" ? n : NaN;
};

/**
 * The corners of a camera's picture, where it is as far away as the point looked at: x ahead of the eye in plan, y across,
 * z as its other heights. ViewAngle is the angle across the picture. Null for a view they don't follow from so.
 */
function cornersOf(v: Values): Readonly<Record<string, number>> | null {
  if (v.get("Projection") !== "Perspective" || number(v, "Tilt") !== 0) return null;
  const [along, eye, at, angle, aspect] = ["LineLength", "CameraZPos", "LookToZPos", "ViewAngle", "AspectCustom"].map((n) => number(v, n));
  const away = Math.hypot(along, at - eye);
  const across = away * Math.tan((angle * Math.PI) / 360);
  const up = across / aspect;
  if (!(along > 0) || !(angle > 0 && angle < 180) || !(aspect > 0) || !Number.isFinite(up)) return null;
  const [lean, rise] = [(up * (at - eye)) / away, (up * along) / away];
  return {
    __CameraCorner_TopLeft_X: along - lean,
    __CameraCorner_TopLeft_Y: -across,
    __CameraCorner_TopLeft_Z: at + rise,
    __CameraCorner_BottomRight_X: along + lean,
    __CameraCorner_BottomRight_Y: across,
    __CameraCorner_BottomRight_Z: at - rise,
  };
}

/** What a camera pointed by Rodeo has besides what Rodeo keeps of it. */
function pointed(v: Values): Readonly<Record<string, RecordValue>> {
  const half = number(v, "LineLength") / 2;
  const angle = number(v, "ViewAngle");
  const turn = (angle * Math.PI) / 360;
  return {
    __NewObject: false,
    __ViewAngle2: Math.round(angle),
    // the grips: at half way on an edge of the view, and a quarter of the way ahead, where the name is
    ControlPoint01X: half * Math.cos(turn),
    ControlPoint01Y: half * Math.sin(turn),
    ControlPoint02X: half / 2,
  };
}

interface Cameras {
  readonly format: FormNode;
  readonly was: FormatDef;
  readonly records: { readonly node: FormNode; readonly of: FormNode | null }[];
}

function camerasOf(form: Form, names: ReadonlyMap<number, string>): Cameras[] {
  const found = new Map<number, Cameras>();
  all(form, (n) => {
    if (typeOf(n.data) !== RECORD_FORMAT || names.get(u16(n.data, NAME)) !== CAMERA_PLUGIN) return;
    const was = readFormat(n.data);
    if (was.parametric) found.set(u16(n.data, NAME), { format: n, was, records: [] });
  });
  if (found.size) all(form, (node, of) => void (typeOf(node.data) === RECORD && found.get(recordFormat(node.data))?.records.push({ node, of })));
  return [...found.values()];
}

const isWhole = (f: FormatDef): boolean => f.fields.length === FIELDS.length && f.fields.every((x, i) => x.name === FIELDS[i].name && x.type === FIELDS[i].type);
const isRodeos = (f: FormatDef): boolean => {
  const own = cameraFields();
  return f.fields.length === own.length && f.fields.every((x, i) => x.name === own[i].name && x.type === own[i].type);
};

/** which of the GUIDs worked out from a camera's its locus and its name have */
const LOCUS_OF = 1;
const NAME_OF = 2;

/** Puts the 3D locus and the name a camera's drawing has in one that has neither. */
function complete(object: FormNode, name: string, at: number, scale: number): void {
  if (object.members.some((m) => typeOf(m.data) === LOCUS3D || typeOf(m.data) === TEXT)) return;
  const like = object.members[0].data;
  const look = like.subarray(LOOK, LOOK_END);
  const own = (d: Uint8Array, k: number): FormNode => {
    guidFrom(d, object.data, k);
    return nodeOf(d);
  };
  const made = [own(record(LOCUS3D, LOCUS3D_LENGTH, like, look), LOCUS_OF)];
  if (name) {
    // it reads level, however the camera is turned
    const angle = (-Math.atan2(f64(object.data, PLUGIN_MATRIX + 8), f64(object.data, PLUGIN_MATRIX)) * 180) / Math.PI;
    const text = writeGeometry(builtinTemplates().get(TEXT)!.recs[0], { kind: "text", at: { x: at, y: 0 }, text: name, height: LABEL * scale, hAlign: 2, vAlign: 1, angle });
    text.set(like.subarray(CLASS, CLASS_END), CLASS);
    text.set(look, LOOK);
    made.push(own(text, NAME_OF));
  }
  object.members = [...object.members, ...made];
}

/** Whether a record may be a camera of Rodeo's saved with its locus and name: a quick look, before the drawing is read for them. */
export const isSavedCamera = (d: Uint8Array): boolean => d[0x19] === PLUGIN && d.length > PLACED && u16(d, NUMBER) === CAMERA_NUMBER && maker(d) !== "vectorworks";

/** The records of a drawing with what `complete` put in its cameras taken off; null when there is none. */
export function restoreCameras(records: readonly Uint8Array[]): Uint8Array[] | null {
  if (!records.some(isSavedCamera)) return null;
  const form = readForm(records);
  if (!form) return null;
  let some = false;
  all(form, (n) => {
    if (!isSavedCamera(n.data)) return;
    const put = [LOCUS_OF, NAME_OF].map((k) => {
      const d = new Uint8Array(GUID + 16);
      guidFrom(d, n.data, k);
      return d.subarray(GUID);
    });
    const left = n.members.filter((m) => !put.some((g) => g.every((b, i) => m.data[GUID + i] === b)));
    if (left.length === n.members.length) return;
    n.members = left;
    some = true;
  });
  return some ? writeForm(form) : null;
}

/** Whether two of a parameter's values are the same, as near as they are written. */
const alike = (a: RecordValue, b: RecordValue): boolean => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= 1e-9 * (1 + Math.abs(b)));

/** Brings the cameras Rodeo made, and those it pointed, to what Vectorworks keeps of one. */
export function settleCameras(form: Form, names: ReadonlyMap<number, string>, year: number, scale: number, scaleOf: (layer: Uint8Array) => number): void {
  if (year < OLDEST) return;
  const scales = new Map<FormNode, number>();
  for (const { format, was, records } of camerasOf(form, names)) {
    const values = records.map((r) => readValues(r.node.data, was));
    // a format gains fields only with all of its records
    const grows = isRodeos(was) && allOurs(format, ...format.aux, ...format.members) && values.every((v) => v !== null);
    if (!grows && !isWhole(was)) continue;
    if (grows) format.data = encodePluginFormat(format.data, FIELDS);
    const now = grows ? readFormat(format.data) : was;
    if (!scales.size) {
      const visit = (nodes: readonly FormNode[], at: number): void => {
        for (const n of nodes) {
          if (typeOf(n.data) === PLUGIN) scales.set(n, at);
          visit(n.members, at);
        }
      };
      visit(form.document, scale);
      for (const layer of form.layers) visit([layer], typeOf(layer.data) === LAYER ? scaleOf(layer.data) : scale);
    }
    records.forEach(({ node, of }, r) => {
      if (!values[r]) return;
      const held = new Map(values[r].map((f) => [f.name, f.value]));
      const object = of && typeOf(of.data) === PLUGIN && allOurs(of, node) && drawnHere(of) ? of : null;
      if (!grows && !object) return;
      const v = grows ? new Map(FIELDS.map((f) => [f.name, held.get(f.name) ?? f.value])) : new Map(held);
      if (object) {
        if (grows) for (const [name, value] of Object.entries(pointed(v))) v.set(name, value);
        for (const [name, value] of Object.entries(cornersOf(v) ?? {})) if (!alike(v.get(name)!, value)) v.set(name, value);
      }
      if (grows || [...v].some(([name, value]) => held.get(name) !== value)) {
        const next = now.fields.map((f) => v.get(f.name)!);
        node.data = grows ? encodeRecord(node.data, now, next) : encodeRecord(node.data, now, next, now, now.fields.map((_, i) => i));
      }
      if (!object) return;
      const named = String(v.get("DisplayOption")).endsWith("Name");
      complete(object, named ? String(v.get("Name")) : "", number(v, "ControlPoint02X"), scales.get(object) ?? scale);
      if (object.data[PLACED] === 0 && (year < NUMBERED || u16(object.data, NUMBER) === CAMERA_NUMBER)) return;
      object.data = object.data.slice();
      object.data[PLACED] = 0;
      if (year >= NUMBERED) setU16(object.data, NUMBER, CAMERA_NUMBER);
    });
  }
}

/** What is wrong with the drawing's cameras. */
export function cameraFaults(form: Form, names: ReadonlyMap<number, string>, year: number): string[] {
  const out = new Set<string>();
  if (year < OLDEST) return [];
  for (const { was, records } of camerasOf(form, names)) {
    if (!isWhole(was)) out.add("a camera without the parameters Vectorworks gives one");
    for (const { node, of } of records) {
      const held = readValues(node.data, was);
      if (!held) out.add("a camera's parameters don't fit their format");
      if (!held || !of || typeOf(of.data) !== PLUGIN) continue;
      if (year >= NUMBERED && u16(of.data, NUMBER) !== CAMERA_NUMBER) out.add("a camera without the number of its plug-in");
      const v = new Map(held.map((f) => [f.name, f.value]));
      if (Object.entries(cornersOf(v) ?? {}).some(([name, value]) => v.has(name) && Math.abs(number(v, name) - value) > 1e-6 * (1 + Math.abs(value)))) out.add("a camera whose picture isn't where it looks");
      const [z, eye, above] = [f64(of.data, PLUGIN_MATRIX + 88), number(v, "__Point3DCameraZ"), number(v, "CameraZPos")];
      if (Math.abs(eye - z - above) > 1e-3) out.add("a camera of two heights");
    }
  }
  return [...out];
}
