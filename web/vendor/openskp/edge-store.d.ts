/**
 * Edge endpoint storage.
 *
 * A `Map<number, [v1, v2]>` costs ~100 bytes per edge: every `[v1, v2]` is
 * a separate JS array with its own object header, and every Map entry adds
 * hash-bucket overhead on top. The endpoints themselves are two vertex ids.
 * On a real 411 MB legacy file that is 0.24 GB of the 2.27 GB the reader
 * keeps alive after the walk (openskp#201).
 *
 * The endpoints move into one flat `Uint32Array` (`[v1, v2, v1, v2, ...]`
 * in insertion order), next to an insertion-ordered id list, as
 * `vertex-store.ts` does for coordinates. Like vertex ids, edge ids are not
 * dense in real files (~39% across this repository's fixtures, see
 * `edge-flags.ts`), so an id -> index mapping is needed, and this module
 * provides three behind one interface so they can be benchmarked rather
 * than chosen blind:
 *
 * - {@link MapEdgeStore}: `Map<id, index>`. O(1) lookup; the Map is the
 *   dominant remaining cost.
 * - {@link SortedEdgeStore}: a sorted `Uint32Array` of ids plus binary
 *   search. O(log n) lookup, denser.
 * - {@link DenseEdgeStore}: an `Int32Array` indexed by `id - baseId`, sized
 *   to the id span (like `EdgeFlagStore`). O(1) and the densest at real
 *   id densities, with a guard that falls back to a Map when the ids are
 *   too sparse for a span-sized array to pay off.
 *
 * All three preserve insertion order for iteration, which
 * `buildDefinition()` relies on, and reproduce the Map's values exactly:
 * an endpoint is a vertex id (u32 in both formats) or `null`. Anything else
 * - which neither reader produces today - is kept verbatim in a side Map
 * rather than narrowed, so the store can never silently change a value.
 */
/** An edge's endpoints, as the readers store them. */
export type EdgeEnds = [number | null, number | null];
/** Read/write access to a definition's edges, keyed by edge id. */
export interface EdgeStore {
    /** Number of stored edges. */
    readonly size: number;
    /** Store (or overwrite) an edge's endpoints. */
    set(id: number, ends: EdgeEnds): void;
    /** Endpoints for `id` as a fresh tuple, or `undefined` when absent -
     * matching `Map.prototype.get`. Allocates; hot paths use `v1`/`v2`. */
    get(id: number): EdgeEnds | undefined;
    has(id: number): boolean;
    /** First endpoint of `id`: a vertex id, `null`, or `undefined` when the
     * edge is absent. No allocation. */
    v1(id: number): number | null | undefined;
    /** Second endpoint of `id`, as {@link v1}. */
    v2(id: number): number | null | undefined;
    /** Ids and endpoints in insertion order. */
    entries(): IterableIterator<[number, EdgeEnds]>;
}
/**
 * Shared endpoint storage. Subclasses differ only in how they map an id to
 * its slot.
 */
declare abstract class BaseEdgeStore implements EdgeStore {
    /** `[v1, v2]` per slot, in insertion order. */
    protected ends: Uint32Array<ArrayBuffer>;
    /** Ids in insertion order; `idList[i]` owns slot `i`. */
    protected idList: Uint32Array<ArrayBuffer>;
    protected count: number;
    /** Endpoints that are not a u32 vertex id or `null`, keyed by
     * `slot * 2 + end`. Empty on every real file measured. */
    private side;
    get size(): number;
    private grow;
    /** Slot for `id`, or -1. */
    protected abstract slotOf(id: number): number;
    /** Record that `id` now owns `slot`. */
    protected abstract remember(id: number, slot: number): void;
    private write;
    private read;
    set(id: number, ends: EdgeEnds): void;
    get(id: number): EdgeEnds | undefined;
    has(id: number): boolean;
    v1(id: number): number | null | undefined;
    v2(id: number): number | null | undefined;
    entries(): IterableIterator<[number, EdgeEnds]>;
}
/** id -> slot via a `Map`. O(1) lookup; the Map dominates memory. */
export declare class MapEdgeStore extends BaseEdgeStore {
    private index;
    protected slotOf(id: number): number;
    protected remember(id: number, slot: number): void;
}
/**
 * id -> slot via binary search over a sorted id array. Ids arrive in
 * essentially ascending order in real files, so this is usually an append;
 * an out-of-order id is inserted in place.
 */
export declare class SortedEdgeStore extends BaseEdgeStore {
    /** Ids in ASCENDING order (unlike `idList`, which is insertion order). */
    private sortedIds;
    /** `slots[i]` is the storage slot for `sortedIds[i]`. */
    private slots;
    private sortedCount;
    /** Index into `sortedIds` where `id` is, or `-(insertionPoint) - 1`. */
    private search;
    protected slotOf(id: number): number;
    protected remember(id: number, slot: number): void;
}
/**
 * id -> slot via an `Int32Array` indexed by `id - baseId` (-1 = absent),
 * sized to the observed id span. Re-basing for an id below the base leaves
 * headroom proportional to the span used, the fix #394 made to
 * `EdgeFlagStore`, so descending ids re-base O(log n) times. When the span
 * would exceed {@link DENSE_MAX_SPAN_PER_EDGE} entries per edge, the index
 * converts once to a Map and stays one.
 */
export declare class DenseEdgeStore extends BaseEdgeStore {
    private dense;
    private baseId;
    /** Highest offset in use in `dense`. */
    private high;
    private fallback;
    protected slotOf(id: number): number;
    private tooSparse;
    private toMap;
    protected remember(id: number, slot: number): void;
}
/**
 * The implementation the parsers use.
 *
 * Chosen by measurement - see `tests/bench/edge-store-bench.ts`. One store
 * per definition of 600 edges (the legacy file's average), at the id
 * densities real files show:
 *
 * | storage                     | bytes/edge at ~20% | at ~50% | lookup  |
 * |-----------------------------|-------------------:|--------:|--------:|
 * | today: `Map<id,[v1,v2]>`    | 112                | 112     | 16.3 ns |
 * | `Map<id,index>`             | 69                 | 69      | 24.6 ns |
 * | sorted `Uint32Array`        | 36                 | 36      | 51.1 ns |
 * | dense `Int32Array`          | 49                 | 35      | 9.9 ns  |
 *
 * Unlike vertices (#208), the dense index wins on both axes: the loop
 * reconstruction reads one endpoint per edge use, so lookups dominate, and
 * at real densities the span-sized index costs 8 to 20 bytes per edge, far
 * below a Map entry. The sorted array is slightly smaller on legacy files
 * but 5x slower on the hot path. {@link MapEdgeStore} and
 * {@link SortedEdgeStore} stay tested and benchmarked so the choice remains
 * re-checkable.
 */
export declare const DefaultEdgeStore: typeof DenseEdgeStore;
export {};
