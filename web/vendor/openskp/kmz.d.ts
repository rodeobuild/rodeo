import { PrimitiveFilter } from './dae';
import type { SkpFile } from './index';
import { SkpModel, SkpScene } from './model';
/** Tags SketchUp creates for the ground it imports with a geo-location. */
export declare const LOCATION_TAGS: RegExp;
/** Supported KML `<altitudeMode>` values. */
export declare const ALTITUDE_MODES: readonly ['relativeToGround', 'absolute', 'clampToGround'];
export type AltitudeMode = (typeof ALTITUDE_MODES)[number];
/** Where a model's origin sits on the globe. */
export declare class GeoLocation {
    readonly latitude: number;
    readonly longitude: number;
    readonly heading: number;
    constructor(latitude: number, longitude: number, heading?: number);
}
/**
 * Read a {@link GeoLocation} from a model's attribute dictionaries, or `null`
 * unless `GeoReference.UsesGeoReferencing` is set.
 */
export declare function locationFromAttributes(attributeDictionaries: Record<string, Record<string, unknown>> | undefined | null): GeoLocation | null;
/** The model's own geo-location, or `null` if it has none. */
export declare function locationFromModel(model: SkpModel): GeoLocation | null;
/**
 * Default KMZ primitive filter: skips SketchUp's imported location ground
 * (`Location Terrain`, `Location Snapshot`, `Google Earth Terrain`,
 * `Google Earth Snapshot`) and anything on a hidden tag.
 */
export declare function defaultInclude(scene: SkpScene): PrimitiveFilter;
/** Options for {@link toKML}. */
export interface KmlOptions {
    /** Altitude in metres, interpreted per `altitudeMode` (default `0`). */
    altitude?: number;
    /** `'relativeToGround'` (default), `'absolute'`, or `'clampToGround'`. */
    altitudeMode?: string;
    /** Model height in metres, used only to frame `<LookAt>` range. */
    height?: number;
}
/** Build the KML document placing one COLLADA model at `location`. */
export declare function toKML(name: string, location: GeoLocation, modelHref: string, options?: KmlOptions): string;
/** Options for {@link toKMZBytes} and {@link exportKMZ}. */
export interface KmzOptions {
    /** Explicit placement; read from the model's `GeoReference` when omitted. */
    location?: GeoLocation;
    /** Altitude in metres (default `0`). */
    altitude?: number;
    /** `'relativeToGround'` (default), `'absolute'`, or `'clampToGround'`. */
    altitudeMode?: string;
    /** Primitive filter; {@link defaultInclude} when omitted. */
    include?: PrimitiveFilter;
    /** Reuse an already-built scene instead of building one. */
    scene?: SkpScene;
    /** Placemark name; the file's stem (or `'model'`) when omitted. */
    name?: string;
}
/** Build a KMZ archive (ZIP bytes) for a model. */
export declare function toKMZBytes(skp: SkpFile, options?: KmzOptions): Uint8Array;
/** Write a Google Earth `.kmz` file for a model (Node.js environment only). */
export declare function exportKMZ(skp: SkpFile, outputPath: string, options?: KmzOptions): void;
