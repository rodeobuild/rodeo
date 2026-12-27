/**
 * Compute face normal using Newell's method on a loop of 3D points.
 *
 * @param points - Ordered list of 3D coordinates representing a polygon loop.
 * @returns Normal vector [nx, ny, nz] or null if degenerate.
 */
export declare function computeFaceNormal(points: [number, number, number][]): [number, number, number] | null;
/**
 * Projects 3D loop vertices onto a 2D plane using the face normal,
 * runs 'earcut' on the flat coordinates, and maps the resulting triangle indices
 * back to the original 3D vertex IDs.
 *
 * @param vertices3D - Map or record lookup of vertex coordinates by ID.
 * @param loops - Array of loops, where each loop is an array of vertex IDs.
 * @param normal - 3D plane normal vector [nx, ny, nz].
 * @returns Array of triangles, where each triangle is [vId0, vId1, vId2].
 */
export declare function triangulateFace3D(vertices3D: Map<number, {
    x: number;
    y: number;
    z: number;
} | [number, number, number] | number[]> | Record<number, {
    x: number;
    y: number;
    z: number;
} | [number, number, number] | number[]> | {
    get(id: number): {
        x: number;
        y: number;
        z: number;
    } | [number, number, number] | number[] | undefined;
}, loops: number[][], normal: [number, number, number]): number[][];
