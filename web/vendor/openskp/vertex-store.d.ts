/**
 * Vertex coordinate storage.
 *
 * A `Map<number, [x, y, z]>` costs ~92 MB per million vertices: every
 * `[x, y, z]` is a separate JS array with its own object header, and every
 * Map entry adds hash-bucket overhead on top. The coordinates themselves
 * are 24 bytes. That overhead is the dominant term in this package's
 * memory use on large files.
 *
 * Coordinates move into one flat `Float64Array` (f64, not f32: the file
 * stores doubles and narrowing would silently change parsed geometry).
 * Ids are NOT dense in real files - measured across this repository's
 * fixtures, vertex ids are ~33% dense on aggregate and as low as 7.6%
 * within a single definition - so indexing the array by raw id would waste
 * more than it saves. An id -> index mapping is therefore mandatory, and
 * this module provides two implementations of it behind one interface so
 * they can be benchmarked against real files rather than chosen blind:
 *
 * - {@link MapVertexStore}: `Map<id, index>`. O(1) lookup, but the Map is
 *   then the dominant remaining cost (~57 MB/1M measured).
 * - {@link SortedVertexStore}: a sorted `Uint32Array` of ids plus binary
 *   search. O(log n) lookup, denser (~42 MB/1M measured).
 *
 * Both preserve insertion order for iteration, which the parsers and
 * `buildDefinition()` rely on.
 */
/** Read/write access to a definition's vertex coordinates, keyed by id. */
export interface VertexStore {
    /** Number of stored vertices. */
    readonly size: number;
    /** Store (or overwrite) a vertex's coordinates. */
    set(id: number, xyz: [number, number, number]): void;
    /** Coordinates for `id`, or `undefined` when absent - matching
     * `Map.prototype.get`, so existing `!`/`?? ` handling is unchanged. */
    get(id: number): [number, number, number] | undefined;
    has(id: number): boolean;
    /** Ids and coordinates in insertion order. */
    entries(): IterableIterator<[number, [number, number, number]]>;
    /** Ids in insertion order. */
    ids(): IterableIterator<number>;
}
/**
 * Shared coordinate storage: a flat `Float64Array` holding
 * `[x, y, z, x, y, z, ...]` in insertion order, plus the insertion-ordered
 * id list. Subclasses differ only in how they map an id to its slot.
 */
declare abstract class BaseVertexStore implements VertexStore {
    protected coords: Float64Array<ArrayBuffer>;
    /** Ids in insertion order; `idList[i]` owns slot `i`. */
    protected idList: Uint32Array<ArrayBuffer>;
    protected count: number;
    get size(): number;
    protected grow(): void;
    /** Slot for `id`, or -1. */
    protected abstract slotOf(id: number): number;
    /** Record that `id` now owns `slot`. */
    protected abstract remember(id: number, slot: number): void;
    set(id: number, xyz: [number, number, number]): void;
    get(id: number): [number, number, number] | undefined;
    has(id: number): boolean;
    entries(): IterableIterator<[number, [number, number, number]]>;
    ids(): IterableIterator<number>;
}
/** id -> slot via a `Map`. O(1) lookup; the Map dominates memory. */
export declare class MapVertexStore extends BaseVertexStore {
    private index;
    protected slotOf(id: number): number;
    protected remember(id: number, slot: number): void;
}
/**
 * id -> slot via binary search over a sorted id array.
 *
 * Ids arrive in essentially ascending order in real files, so the sorted
 * array is usually built by appending; the out-of-order case is handled by
 * inserting in place, which keeps lookups correct at the cost of a memmove
 * on the rare unsorted write.
 */
export declare class SortedVertexStore extends BaseVertexStore {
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
 * The implementation the parsers use.
 *
 * Chosen by measurement, not preference - see
 * `tests/bench/vertex-store-bench.ts`. At 1M vertices and the ~33% id
 * density real files show:
 *
 * | storage                      | memory | vs today | lookup    |
 * |------------------------------|--------|----------|-----------|
 * | today: `Map<id,[x,y,z]>`     | 92 MB  | 1.0x     | 1068 ns   |
 * | `Map<id,index>`              | 57 MB  | **1.6x** | 1088 ns   |
 * | sorted `Uint32Array`         | 42 MB  | 2.2x     | 1445 ns   |
 *
 * The sorted array saves more memory but costs ~35% on lookup, and lookup
 * is the hot path: `face-groups.ts` calls `get()` once per triangle corner,
 * so gets vastly outnumber writes. `MapVertexStore` takes the larger share
 * of the memory win at parity on speed, which is the better trade for a
 * library whose scene building is already the expensive half.
 *
 * {@link SortedVertexStore} is kept, tested and benchmarked rather than
 * deleted: it is the right choice if lookups ever stop dominating, and
 * keeping it makes the decision re-checkable instead of folklore.
 */
export declare const DefaultVertexStore: typeof MapVertexStore;
export {};
