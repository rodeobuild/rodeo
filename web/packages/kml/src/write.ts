// File > Export > Export KML…'s writing: the 3D view's triangles as KML polygons on the Earth, a
// folder for each layer and a placemark for each object, in its colour, for Google Earth to show.
// Vectorworks' help says only that it exports 3D components to KML, so the shape of the file is
// KML 2.2's plain geometry: no COLLADA model inside a KMZ.

import { NO_WASM } from "@rodeo.build/format";
import type { Mesh3D, Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";

export interface KmlPlace {
  readonly lat: number;
  readonly lon: number;
}

export interface KmlOptions {
  readonly name: string;
  /** a layer's name by its id, and an object's */
  layerName(id: string): string;
  objectName(id: string): string;
  /** where a drawing point (mm) is */
  place(p: Pt): KmlPlace;
  /** added to each height, mm */
  zOffset: number;
}

const escapeXml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fixed = (v: number, places: number): string => String(Number(v.toFixed(places)));

/** A CSS colour as KML has it: alpha, blue, green, red. */
function kmlColour(css: string, opacity: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(css);
  const alpha = Math.round(Math.min(1, Math.max(0, opacity)) * 255)
    .toString(16)
    .padStart(2, "0");
  return m ? `${alpha}${m[3]}${m[2]}${m[1]}`.toLowerCase() : `${alpha}c8c8c8`;
}

/**
 * The module writes a drawing with at least this many triangles (moduleWritesKml, the route's gate). It is judged on the
 * first export on a fresh module instance as well as warm, since that is what a user sees. A fresh instance's first call
 * costs about 0.05 to 0.1 ms more than a warm one whatever the size, so below about 30 triangles the TypeScript is as fast
 * (1 triangle: first call 0.05 ms against 0.02; 30: 0.10 against 0.10, warm 0.030 against 0.059). From 100 triangles the
 * module wins both ways by about 2 times (first call 0.12 to 0.14 ms against 0.30, warm 0.09 against 0.22), and the margin
 * holds up to a public sample of 447,728 triangles (first call 428 to 440 ms against 920, warm 380 to 385 against 896),
 * so the gate is 100 with that margin. kmlExportRoute.check.ts measures both sides either side of it.
 */
export const MODULE_MIN_TRIANGLES = 100;

/** Triangles in a mesh list, as write.ts counts them: each whole nine numbers. */
export function triangleCount(meshes: readonly Mesh3D[]): number {
  let n = 0;
  for (const m of meshes) n += Math.floor(m.triangles.length / 9);
  return n;
}

/** The route's gate: whether kml.wasm writes these meshes (kmlExportRoute.check.ts times both writers either side of it). */
export function moduleWritesKml(meshes: readonly Mesh3D[]): boolean {
  return triangleCount(meshes) >= MODULE_MIN_TRIANGLES;
}

/**
 * The meshes as a KML document: kml.wasm's text when the program has handed it the module and the drawing passes the
 * gate (moduleWritesKml), else the TypeScript's. Both give the same text to the bit (kmlWriteWasm.check.ts).
 */
export function kmlDocument(meshes: readonly Mesh3D[], o: KmlOptions): string {
  if (wasm.inUse() && moduleWritesKml(meshes)) {
    const out = kmlDocumentWasm(meshes, o);
    if (out !== NO_WASM) return out;
  }
  return kmlDocumentTs(meshes, o);
}

/**
 * The same document with its text made in kml.wasm (write.rs), or NO_WASM when no module is in use. The module's
 * formatting writes each corner's digits as toFixed, Number and String would, without the round trip through a
 * number's text; the gather (the places, the colours, the counts) is the same on either side.
 */
export function kmlDocumentWasm(meshes: readonly Mesh3D[], o: KmlOptions): string | typeof NO_WASM {
  if (!wasm.inUse()) return NO_WASM;
  const g = gatherKml(meshes, o);
  return wasm.call(4, [o.name, g.styles, g.layerNames, g.objectNames, g.objLayer, g.objStyle, g.objTris, g.corners]) as string | typeof NO_WASM;
}

/** The document's plain data, in the order the file places it (write.rs's inputs). */
function gatherKml(meshes: readonly Mesh3D[], o: KmlOptions) {
  const styles = new Map<string, number>();
  const layers = new Map<string, Mesh3D[]>();
  for (const m of meshes) {
    const colour = kmlColour(m.color, m.opacity);
    if (!styles.has(colour)) styles.set(colour, styles.size);
    const list = layers.get(m.layerId);
    if (list) list.push(m);
    else layers.set(m.layerId, [m]);
  }
  const layerNames: string[] = [];
  const objectNames: string[] = [];
  const objLayer: number[] = [];
  const objStyle: number[] = [];
  const objTris: number[] = [];
  // nine numbers a triangle, each mesh's whole triangles: every mesh is on one layer and one object, so this is all of them
  const corners = new Float64Array(triangleCount(meshes) * 9);
  let at = 0;
  for (const [layerId, list] of layers) {
    const layer = layerNames.length;
    layerNames.push(o.layerName(layerId));
    const objects = new Map<string, Mesh3D[]>();
    for (const m of list) {
      const of = objects.get(m.objectId);
      if (of) of.push(m);
      else objects.set(m.objectId, [m]);
    }
    for (const [objectId, parts] of objects) {
      objectNames.push(o.objectName(objectId));
      objLayer.push(layer);
      objStyle.push(styles.get(kmlColour(parts[0].color, parts[0].opacity))!);
      let triangles = 0;
      for (const m of parts) {
        const t = m.triangles;
        for (let i = 0; i + 8 < t.length; i += 9) {
          triangles++;
          for (let k = 0; k < 9; k += 3) {
            const p = o.place({ x: t[i + k], y: t[i + k + 1] });
            corners[at++] = p.lon;
            corners[at++] = p.lat;
            corners[at++] = (t[i + k + 2] + o.zOffset) / 1000;
          }
        }
      }
      objTris.push(triangles);
    }
  }
  return { styles: [...styles.keys()], layerNames, objectNames, objLayer, objStyle, objTris, corners };
}

function kmlDocumentTs(meshes: readonly Mesh3D[], o: KmlOptions): string {
  const styles = new Map<string, string>();
  const layers = new Map<string, Mesh3D[]>();
  for (const m of meshes) {
    const colour = kmlColour(m.color, m.opacity);
    if (!styles.has(colour)) styles.set(colour, `c${styles.size}`);
    const list = layers.get(m.layerId);
    if (list) list.push(m);
    else layers.set(m.layerId, [m]);
  }
  const corner = (t: Float32Array | readonly number[], i: number): string => {
    const p = o.place({ x: t[i], y: t[i + 1] });
    return `${fixed(p.lon, 9)},${fixed(p.lat, 9)},${fixed((t[i + 2] + o.zOffset) / 1000, 3)}`;
  };
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', '<kml xmlns="http://www.opengis.net/kml/2.2">', "<Document>", `<name>${escapeXml(o.name)}</name>`];
  for (const [colour, id] of styles) out.push(`<Style id="${id}"><LineStyle><width>0</width></LineStyle><PolyStyle><color>${colour}</color><outline>0</outline></PolyStyle></Style>`);
  for (const [layerId, list] of layers) {
    out.push("<Folder>", `<name>${escapeXml(o.layerName(layerId))}</name>`);
    // an object's meshes go in one placemark
    const objects = new Map<string, Mesh3D[]>();
    for (const m of list) {
      const of = objects.get(m.objectId);
      if (of) of.push(m);
      else objects.set(m.objectId, [m]);
    }
    for (const [objectId, parts] of objects) {
      out.push("<Placemark>", `<name>${escapeXml(o.objectName(objectId))}</name>`, `<styleUrl>#${styles.get(kmlColour(parts[0].color, parts[0].opacity))}</styleUrl>`, "<MultiGeometry>");
      for (const m of parts) {
        const t = m.triangles;
        for (let i = 0; i + 8 < t.length; i += 9) {
          const ring = [corner(t, i), corner(t, i + 3), corner(t, i + 6), corner(t, i)];
          out.push(`<Polygon><altitudeMode>relativeToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>${ring.join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`);
        }
      }
      out.push("</MultiGeometry>", "</Placemark>");
    }
    out.push("</Folder>");
  }
  out.push("</Document>", "</kml>", "");
  return out.join("\n");
}
