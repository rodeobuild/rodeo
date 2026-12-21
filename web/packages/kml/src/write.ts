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
  /**
   * The same places for many points at once: x, y pairs in, lat, lon pairs out (the same values as place). The module
   * path (kmlDocumentWasm) asks for every corner in one call when given; without it each corner goes through place.
   */
  placeFlat?(xy: Float64Array): Float64Array;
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
 * The route's gate (moduleWritesKml). Once operation 4 has run on the module (`wasm.warm(4)`: its warm-up, below, which
 * the editor runs while the Export KML dialog asks, or an earlier export), every drawing goes to it: its code is compiled,
 * and its first export wins from one triangle. In Chromium 156 (2026-12-14, a fresh browser a sample, the median of 5) a
 * warmed module's first export of one triangle takes 0.07 ms against the TypeScript's 0.20, 100 0.25 against 0.52, 1,000
 * 2.0 against 2.3; kmlExportRoute.check.ts holds it in fresh Node processes (warmed first call against the TypeScript's).
 *
 * Until then (a program that hands over the module and never warms it), the module writes a drawing with at least this
 * many triangles: its first call compiles the code it reaches (V8 compiles each function on its first call, about 1.5 ms
 * here), which only a drawing this big makes up for. In fresh Node processes the first call wins from 1,000 triangles
 * (3.7 to 3.8 ms against 3.8 to 3.9; 2026-12-14, kmlExportRoute.check.ts), but in Chromium 156, where users run it, it
 * loses to 3,000 (a fresh browser a sample, the median of 5: 1,000 triangles 3.6 ms against 2.3, 2,000 4.8 against 3.5,
 * 3,000 5.8 against 4.9) and wins at 5,000 (7.7 against 7.9). So the gate is 5,000.
 *
 * 2026-12-15, Chromium, the first call on a fresh page whose module came from the cache (op 4 not yet run there; the
 * gather in TypeScript, the TypeScript's toFixed, ms, TypeScript against module): 5,000 triangles 4.9 against 7.4 (loses
 * 51%), 10,000 9.1 against 11.2 (loses 24%), 20,000 17.2 against 17.1 (level), 30,000 24.3 against 22.8 (wins 6%), 40,000
 * 32.4 against 28.6 (wins 12%), 60,000 47.2 against 44.3 (wins 6%). The unwarmed gate is 30,000 (was 5,000, which lost on
 * this first call). Warm it wins at every size measured: 100 triangles 67 against 53 µs, 1,000 668 against 500 µs, 20,000
 * 14.5 against 10.5 ms.
 */
export const MODULE_MIN_TRIANGLES = 30_000;

/** Triangles in a mesh list, as write.ts counts them: each whole nine numbers. */
export function triangleCount(meshes: readonly Mesh3D[]): number {
  let n = 0;
  for (const m of meshes) n += Math.floor(m.triangles.length / 9);
  return n;
}

/** The route's gate: whether kml.wasm writes these meshes, warm or big enough (kmlExportRoute.check.ts times both writers either side of it). */
export function moduleWritesKml(meshes: readonly Mesh3D[]): boolean {
  return wasm.warm(4) || triangleCount(meshes) >= MODULE_MIN_TRIANGLES;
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

/** The warm-up's made-up meshes and options, and a made-up file of a point, a path and a polygon with a style. */
function warmInputs(): { meshes: Mesh3D[]; o: KmlOptions; kml: string } {
  const tri = (dx: number): Float32Array => Float32Array.from([0, 0, 0, 1000 + dx, 0, 0, 0, 1000, 2500, 500, 500, 0, 1500 + dx, 500, 0, 500, 1500, 3000]);
  const meshes = [
    { objectId: "a", layerId: "1", triangles: tri(0), color: "#c08040", opacity: 1 },
    { objectId: "b", layerId: "2", triangles: tri(250), color: "#4080c0", opacity: 0.5 },
  ] as unknown as Mesh3D[];
  const o: KmlOptions = { name: "Warm", layerName: (id) => `Layer ${id}`, objectName: (id) => `Object ${id}`, place: (p) => ({ lat: 51.5 + p.y * 9e-9, lon: -0.12 + p.x * 1.4e-8 }), zOffset: 0 };
  const kml = '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Warm</name><Style id="s"><LineStyle><color>ff0000ff</color><width>2</width></LineStyle><PolyStyle><color>7f00ff00</color></PolyStyle></Style><Folder><name>Site</name><Placemark><name>Gate</name><Point><coordinates>-0.12,51.5,0</coordinates></Point></Placemark><Placemark><name>Path</name><styleUrl>#s</styleUrl><LineString><coordinates>-0.12,51.5 -0.121,51.501 -0.122,51.5</coordinates></LineString></Placemark><Placemark><name>Yard</name><styleUrl>#s</styleUrl><ExtendedData><Data name="use"><value>garden</value></Data></ExtendedData><Polygon><outerBoundaryIs><LinearRing><coordinates>-0.12,51.5 -0.119,51.5 -0.119,51.501 -0.12,51.5</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Folder></Document></kml>';
  return { meshes, o, kml };
}

// the module's warm-up (format's WasmSlot.warmWith): two made-up meshes on two layers, one see-through, placed near a
// made-up georeference, gathered as kmlDocumentWasm gathers them, so operation 4's usual code runs once; and a made-up
// file read (operation 0). Here (warmHere) the meshes go through kmlDocumentWasm, so its gather is compiled too
wasm.warmWith(
  () => {
    const { meshes, o, kml } = warmInputs();
    const g = gatherKml(meshes, o);
    return [
      [4, [o.name, g.styles, g.layerNames, g.objectNames, g.objLayer, g.objStyle, g.objTris, g.corners]],
      [0, [kml, "warm"]],
    ];
  },
  () => {
    const { meshes, o, kml } = warmInputs();
    kmlDocumentWasm(meshes, o);
    wasm.call(0, [kml, "warm"]);
  },
);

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
  const count = triangleCount(meshes) * 3;
  const xy = new Float64Array(count * 2);
  const corners = new Float64Array(count * 3);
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
            xy[2 * at] = t[i + k];
            xy[2 * at + 1] = t[i + k + 1];
            corners[3 * at + 2] = (t[i + k + 2] + o.zOffset) / 1000;
            at++;
          }
        }
      }
      objTris.push(triangles);
    }
  }
  // every corner's place: one call when the options give placeFlat, else place per corner (the same order either way)
  const geo = o.placeFlat ? o.placeFlat(xy) : placeEach(o, xy);
  for (let j = 0; j < at; j++) {
    corners[3 * j] = geo[2 * j + 1];
    corners[3 * j + 1] = geo[2 * j];
  }
  return { styles: [...styles.keys()], layerNames, objectNames, objLayer, objStyle, objTris, corners };
}

/** Each corner's place from x, y pairs, through place (lat, lon pairs out). */
function placeEach(o: KmlOptions, xy: Float64Array): Float64Array {
  const out = new Float64Array(xy.length);
  for (let j = 0; j < xy.length; j += 2) {
    const p = o.place({ x: xy[j]!, y: xy[j + 1]! });
    out[j] = p.lat;
    out[j + 1] = p.lon;
  }
  return out;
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
