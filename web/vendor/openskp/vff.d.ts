import { ParseOptions } from './observability';
export interface SkpContents {
    version: string;
    modelData: Uint8Array;
    materialFiles: Record<string, Uint8Array>;
    /** Raw bytes of meta/meta.dat, or null when the entry is absent. */
    metaData: Uint8Array | null;
}
export declare function validateHeader(data: Uint8Array): boolean;
export declare function readVersion(data: Uint8Array, options?: ParseOptions): string;
/** Extract the model's unit-system string from meta/meta.dat's raw bytes,
 * or null if the expected tags aren't found. */
export declare function readMetaUnits(metaBytes: Uint8Array): string | null;
export declare function extractSkpContents(data: Uint8Array, options?: ParseOptions): SkpContents;
