export declare const ZIP_LOCAL: Uint8Array<ArrayBuffer>;
export declare const VFF_TRAILER_PREFIX: Uint8Array<ArrayBuffer>;
export declare class ZipEntry {
    readonly name: string;
    readonly data: Uint8Array;
    readonly flag: number;
    readonly internalAttr: number;
    constructor(name: string, data: Uint8Array, flag?: number, internalAttr?: number);
    get level(): 0 | 1 | 9;
}
export declare function findSubarray(haystack: Uint8Array, needle: Uint8Array, fromIndex?: number): number;
export declare function crc32Bytes(data: Uint8Array): number;
/** Reflected CRC-32 register after `data` with no pre- or post-inversion. */
export declare function _crcRegister(data: Uint8Array, start?: number): number;
/** `V(k)` for `k = ceil(entries / 2)` via reflected CRC-32 register bit-rewinding. */
export declare function _historyConstant(k: number): number;
export declare function decompressEntry(raw: Uint8Array, method: number): Uint8Array;
export declare function readZip(data: Uint8Array, offset: number): ZipEntry[];
export declare function buildZip(entries: readonly ZipEntry[]): Uint8Array;
export declare function integrityWord(entries: readonly ZipEntry[]): number;
export declare function headerWordOffset(data: Uint8Array): number;
/**
 * Compute SketchUp's VFF header integrity word from ZIP entry CRC-32s.
 *
 * Mirrors Python's `_vff_integrity_word_from_crcs`: applies reflected CRC-32
 * without pre-inversion and with post-inversion to each even-indexed entry's
 * CRC-32 word, then standard CRC-32 to each odd-indexed entry's
 * `(crc - 42) >>> 0` word. Matches genuine SketchUp 2021-2026 saves for any
 * entry count and any `meta/meta.dat` position.
 */
export declare function vffIntegrityWordFromCrcs(crcs: readonly number[]): number;
export declare function storedIntegrityWord(data: Uint8Array): number;
export declare function headerOffset(data: Uint8Array): number;
export declare function verifyIntegrity(data: Uint8Array): boolean;
export declare function buildSkp(header: Uint8Array, entries: readonly ZipEntry[]): Uint8Array;
export declare function entriesOf(data: Uint8Array): ZipEntry[];
