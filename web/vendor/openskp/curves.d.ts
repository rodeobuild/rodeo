import { GeometryBuilder } from './geometry';
export declare const INCHES_TO_M = 0.0254;
/**
 * One chained run of loose edges: its edges in walk order, the vertex ids
 * along it, and whether it returns to its first vertex (which is then NOT
 * repeated at the end).
 */
export interface LooseEdgeRun {
    edgeIds: number[];
    vertexIds: number[];
    closed: boolean;
}
/**
 * An analytic arc recovered for a loose-edge run: points in the run's own
 * frame (metres, glTF Y-up) plus 0-based `[start, mid, end]` index triples
 * into them, ready for IFC4 `IfcArcIndex`.
 */
export interface CurveArc {
    points: [number, number, number][];
    segments: [number, number, number][];
}
export interface PreparedCurveRun {
    edgeIds: number[];
    localVerts: [number, number, number][];
    closed: boolean;
    explicitLayer?: string;
}
export interface PreparedDefCurves {
    runs: PreparedCurveRun[];
    curveEdgeCounts?: Map<number, number>;
}
/** Round `x` to 6 decimal places, matching Python's `round(x, 6)` (exact IEEE-754 binary64 ties-to-even). */
export declare function round6(x: number): number;
/**
 * Order ONE curve's edges into `{ edgeIds, vertexIds, closed }` runs.
 * A SketchUp Curve is a path or a single cycle; if branched, emits the
 * longest walk and orders the remainder again.
 */
export declare function orderCurveEdges(endsOf: (eid: number) => [number, number] | undefined, eids: readonly number[]): LooseEdgeRun[];
/**
 * Turn a definition builder's *loose* edges (edges no face uses) into ordered
 * polyline runs, grouped strictly by `builder.edgeCurves` (`Edge#curve`).
 */
export declare function chainLooseEdges(builder: GeometryBuilder, respectVisibility?: boolean, includeHidden?: boolean): LooseEdgeRun[];
/** Index total edge count per `curveId` in `O(|edgeCurves|)`. */
export declare function indexEdgeCurves(builder: GeometryBuilder): Map<number, number>;
/** Resolve the majority layer of a loose-edge run's edges, or `fallback`. */
export declare function resolveRunLayer(builder: GeometryBuilder, layerIdToName: Map<number, string>, edgeIds: readonly number[], fallback: string): string;
/** Precompute chained loose-edge runs, local vertices, explicit run layers,
 * and per-curve edge counts once for a definition. */
export declare function prepareDefinitionCurves(builder: GeometryBuilder, layerIdToName: Map<number, string>, respectVisibility?: boolean, includeHidden?: boolean): PreparedDefCurves;
/**
 * Recover the analytic circular arc behind one loose-edge run, or `null` when
 * the run is not one whole circular `ArcCurve` whose stored vertices sit on
 * its frame.
 */
export declare function solveRunArc(builder: GeometryBuilder, eids: readonly number[], matrix: readonly number[] | null, pts: readonly [number, number, number][], closed?: boolean, curveEdgeCounts?: ReadonlyMap<number, number>): CurveArc | null;
