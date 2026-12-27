export declare const INCHES_TO_METRES = 0.0254;
export declare const IDENTITY_MATRIX: number[];
export declare const IDENTITY_MATRIX_13: number[];
/**
 * Fold a 13-value instance matrix's scale term (index 12) into its rotation
 * and translation, so index 12 is 1.
 *
 * SketchUp can keep a uniform scale in the transformation's homogeneous term:
 * the 3x3 stays as it is, the translation is in the scaled units, and the 16th
 * value `w` is the divisor (`Transformation#to_a`'s w = 100 means 1/100). The
 * 13-value matrix stores `1/w` at index 12, so a point transforms as
 * `s * (R p + t)` with `s = m[12]`; folding gives the equivalent `(s R) p + s t`
 * with `s = 1`, which every consumer that reads only indices 0-11 handles
 * correctly (openskp#444). A matrix whose scale is already 1 - everything
 * SketchUp writes except that case - is returned unchanged. 16-value matrices
 * are column-major 4x4 and are never folded.
 */
export declare function foldScale(m: number[]): number[];
export declare function transformPoint(matrix: number[], point: [number, number, number]): [number, number, number];
export declare function multiplyMatrices(a: number[], b: number[]): number[];
export declare function zUpToYUp(x: number, y: number, z: number): [number, number, number];
export declare function inchesToMetres(x: number, y: number, z: number): [number, number, number];
export declare function decomposeTranslation(matrix: number[]): [number, number, number];
export declare function isIdentity(matrix: number[], tol?: number): boolean;
