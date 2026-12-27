/**
 * Storage for edges' D307 display-flag byte, keyed by edge id.
 *
 * The payload is a SINGLE BYTE per edge (base 0x06, plus 0x01 hidden,
 * 0x08 soft, 0x10 smooth), which a `Map<number, number>` stores at roughly
 * 30 bytes per entry - about 23x the data itself, once V8's boxed-number
 * and hash-bucket overhead is counted. On a large model that is tens of
 * megabytes spent on a value that fits in a `Uint8Array` slot.
 *
 * Backed by a `Uint8Array` indexed by `id - baseId`, grown geometrically.
 * Edge ids are not dense in real files (~39% across this repository's
 * fixtures), so the array is sized to the observed id SPAN rather than the
 * edge count - still far smaller than the Map it replaces, because one
 * slot costs one byte instead of a whole hash entry.
 *
 * Semantics match the `Map` exactly, including the distinction the legacy
 * (pre-2021 MFC) reader relies on: it only records an edge when its flags
 * are non-zero, so an id that was never written must read back as 0 and
 * report `has() === false`. A separate presence bitmap keeps that
 * observable difference intact rather than conflating "absent" with
 * "stored zero".
 */
export declare class EdgeFlagStore {
    /** Flag byte per slot; index is `id - baseId`. */
    private flags;
    /** One bit per slot recording whether that id was ever written. */
    private present;
    /** Id that maps to slot 0. Set on first write. */
    private baseId;
    private initialized;
    private count;
    /** Highest slot ever handed out; slots above it hold nothing. */
    private highSlot;
    /** Number of ids actually stored. */
    get size(): number;
    private slotFor;
    /** Grow (and, for an id below `baseId`, shift) so `id` has a slot. */
    private ensureSlot;
    set(id: number, flags: number): void;
    /** The stored byte, or `undefined` when the id was never written -
     * matching `Map.prototype.get`, so callers' `?? 0` fallbacks behave
     * exactly as before. */
    get(id: number): number | undefined;
    has(id: number): boolean;
}
