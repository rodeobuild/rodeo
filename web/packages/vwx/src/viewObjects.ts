// What a drawing with no Renderworks camera or Heliodon to copy makes one from: their parameters
// (the names and values FORMAT.md §7 gives, those Rodeo reads and writes) and the plan drawing each
// has. Vectorworks keeps more parameters in these than Rodeo knows; a camera gets the rest as it is saved (formCameras.ts).
// Reading and editing them in Rodeo works as it does for a copied one.

import { NO_WASM } from "@rodeo.build/format";
import type { NewShape, PluginFieldSpec, Pt } from "./types.ts";
import { wasm } from "./wasm.ts";

/** The Renderworks camera's parameters, with the lens it starts with (60° across, 4:3, perspective). */
export function cameraFields(): PluginFieldSpec[] {
  const num = (name: string, value: number): PluginFieldSpec => ({ name, type: 3, value });
  return [
    { name: "Name", type: 4, value: "Camera" },
    { name: "__PrevName", type: 4, value: "Camera" },
    { name: "__Active", type: 2, value: false },
    num("__Point3DCameraX", 0),
    num("__Point3DCameraY", 0),
    num("__Point3DCameraZ", 0),
    num("__Point3DLookToX", 0),
    num("__Point3DLookToY", 0),
    num("__Point3DLookToZ", 0),
    num("CameraZPos", 0),
    num("LookToZPos", 0),
    num("LineLength", 1000),
    num("ViewAngle", 60),
    num("AspectCustom", 4 / 3),
    { name: "Projection", type: 4, value: "Perspective" },
  ];
}

/** A camera's plan drawing in its own frame (x along where it looks): a body, a lens and the two edges of its view `reach` ahead. Runs in Rust (view_objects.rs, op 1360) once the module is in use. */
export function cameraDrawing(reach: number, angle: number): NewShape[] {
  const out = wasm.call(1360, [reach, angle]);
  return out === NO_WASM ? cameraDrawingTs(reach, angle) : (out as NewShape[]);
}

export function cameraDrawingTs(reach: number, angle: number): NewShape[] {
  const half = Math.tan((angle * Math.PI) / 360) * reach;
  const poly = (points: Pt[]): NewShape => ({ kind: "polygon", points, closed: true });
  return [
    poly([{ x: -250, y: -150 }, { x: 150, y: -150 }, { x: 150, y: 150 }, { x: -250, y: 150 }]),
    poly([{ x: 150, y: -90 }, { x: 320, y: -170 }, { x: 320, y: 170 }, { x: 150, y: 90 }]),
    { kind: "line", a: { x: 0, y: 0 }, b: { x: reach, y: half } },
    { kind: "line", a: { x: 0, y: 0 }, b: { x: reach, y: -half } },
  ];
}

/** The sun a Heliodon starts with: Greenwich on 21 June at noon solar time. */
export const DEFAULT_SUN = { latitude: 51.48, month: 6, day: 21, hour: 12 } as const;

/** A Heliodon's parameters, set to DEFAULT_SUN; the ones it works out are written when its sun is set. */
export function heliodonParams(): PluginFieldSpec[] {
  const text = (name: string, value: string): PluginFieldSpec => ({ name, type: 4, value });
  const num = (name: string, value: number): PluginFieldSpec => ({ name, type: 3, value });
  return [
    num("__Latitude", DEFAULT_SUN.latitude),
    text("__NorthSouth", "N"),
    num("__Longitude", 0),
    text("__EastWest", "E"),
    text("StdMeridian", "GMT +00:00 Greenwich"),
    { name: "DaylightSavings", type: 2, value: false },
    { name: "UseSolarTime", type: 2, value: true },
    text("Month", "June"),
    text("Day", "21"),
    text("Time", "12:00"),
    text("SolarTime", ""),
    text("SolarAltitude", ""),
    text("SolarAzimuth", ""),
    text("Sunrise", ""),
    text("Sunset", ""),
    { name: "__C4DHours", type: 1, value: 12 },
    { name: "__C4DMinutes", type: 1, value: 0 },
    { name: "__C4DDay", type: 1, value: 21 },
    { name: "__C4DMonth", type: 1, value: 6 },
  ];
}

/** A Heliodon's plan drawing in its own frame: a compass ring with its north tick, an "N" and the label (time, city, date). */
export function heliodonDrawing(): NewShape[] {
  const R = 1200;
  return [
    { kind: "arc", center: { x: 0, y: 0 }, radius: R, startAngle: 0, sweepAngle: 360 },
    { kind: "line", a: { x: 0, y: 0 }, b: { x: 0, y: R } },
    { kind: "text", at: { x: 0, y: R + 150 }, text: "N", height: 300, hAlign: 1, vAlign: 1, angle: 0 },
    { kind: "text", at: { x: 0, y: -R - 150 }, text: "12:00\r\r21. June", height: 200, hAlign: 1, vAlign: 1, angle: 0 },
  ];
}
