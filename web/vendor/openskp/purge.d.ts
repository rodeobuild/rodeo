import { BinaryInput } from './binary-input';
export interface PurgeOptions {
    /** Report what would be removed without building the output `.skp` bytes. */
    dryRun?: boolean;
}
export interface PurgeResult {
    /** Purged `.skp` bytes, or `null` when `dryRun` is `true`. */
    data: Uint8Array | null;
    written: boolean;
    inputBytes: number;
    outputBytes: number | null;
    modelDataBytesBefore: number;
    modelDataBytesAfter: number;
    definitionsBefore: number;
    definitionsRemoved: number;
    definitionBytesRemoved: number;
    materialsBefore: number;
    materialsRemoved: number;
    tagsBefore: number;
    tagsRemoved: number;
    tagFoldersBefore: number;
    tagFoldersRemoved: number;
    stylesBefore: number;
    stylesRemoved: number;
    archiveEntriesRemoved: number;
    notes: string[];
}
export interface PurgeFileResult extends Omit<PurgeResult, 'data'> {
    inputPath: string;
    outputPath: string | null;
}
/**
 * Purge unused definitions, paint materials, tags, empty tag folders, styles,
 * and thumbnails from a SketchUp 2021+ (VFF) `.skp` buffer.
 *
 * Works in both browsers and Node.js without modifying the input buffer.
 */
export declare function purge(input: BinaryInput, options?: PurgeOptions): PurgeResult;
/** Format a `PurgeResult` or `PurgeFileResult` as plain ASCII text (matching Python's CLI). */
export declare function formatPurgeResult(result: Omit<PurgeResult, 'data'>, labels?: {
    inputPath?: string;
    outputPath?: string | null;
}): string;
/**
 * Node.js file-to-file helper matching Python's `openskp.purge(src, dst, dry_run=...)`.
 * Never modifies `srcPath`, refuses to overwrite `srcPath`, and writes atomically.
 */
export declare function purgeFile(srcPath: string, dstPath?: string | null, options?: PurgeOptions): PurgeFileResult;
