import { BinaryInput } from './binary-input';
export interface RepairOptions {
    /** Inspect damage and report what would be repaired without building output bytes. */
    dryRun?: boolean;
}
export interface RepairResult {
    /** Repaired `.skp` bytes, or `null` when `dryRun` is `true` or damage cannot be repaired safely. */
    data: Uint8Array | null;
    written: boolean;
    repaired: boolean;
    inputBytes: number;
    outputBytes: number | null;
    entriesRecovered: number;
    entriesLost: number;
    fixes: string[];
    unrepaired: string[];
    notes: string[];
}
export interface RepairFileResult extends Omit<RepairResult, 'data'> {
    inputPath: string;
    outputPath: string | null;
}
/**
 * Inspect and repair a damaged SketchUp 2021+ (VFF) `.skp` buffer without
 * modifying the input buffer.
 *
 * Works in both browsers and Node.js.
 */
export declare function repair(input: BinaryInput, options?: RepairOptions): RepairResult;
/** Format a `RepairResult` or `RepairFileResult` as plain ASCII text (matching Python's CLI). */
export declare function formatRepairResult(result: Omit<RepairResult, 'data'>, labels?: {
    inputPath?: string;
    outputPath?: string | null;
}): string;
/**
 * Node.js file-to-file helper matching Python's `openskp.repair(src, dst, dry_run=...)`.
 * Never modifies `srcPath`, refuses to overwrite `srcPath`, and writes atomically.
 */
export declare function repairFile(srcPath: string, dstPath?: string | null, options?: RepairOptions): RepairFileResult;
