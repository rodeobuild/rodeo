export interface TlvHeader {
    offset: number;
    size: number;
}
export interface TlvNode {
    offset: number;
    tag: string;
    size: number;
    children: TlvNode[];
    payload: Uint8Array;
}
/**
 * VFF (2021+) model.dat binary structure uses Type-Length-Value (TLV) records.
 * Most TLV tags carry raw leaf binary/string payloads, but container tags contain
 * nested sub-TLV nodes (e.g. definitions, drawing elements, component instances).
 * CONTAINER_TAGS lists every tag hex ID that the TLV parser must recursively traverse.
 */
export declare const CONTAINER_TAGS: Set<string>;
export declare function readU32(data: Uint8Array, offset: number): number;
export declare function readF64(data: Uint8Array, offset: number): number;
export declare function readI32(data: Uint8Array, offset: number): number;
export declare function parseVarInt(data: Uint8Array, offset: number, length: number): number;
/**
 * Deepest container nesting the parser follows. A real model.dat nests about
 * a dozen levels (the deepest file checked reaches 11); a hostile file can
 * nest tens of thousands, which would overflow the call stack before any
 * error could be reported, so deeper input throws a {@link SkpParseError}.
 */
export declare const MAX_TLV_DEPTH = 64;
export declare function wrappedModelRecords(end: number, tag: (offset: number) => number, length: (offset: number) => number): TlvHeader[] | null;
export declare function tlvHeaders(start: number, end: number, length: (offset: number) => number, container: (offset: number) => boolean): TlvHeader[];
export declare function tlvHeadersBuffer(data: Uint8Array, start: number, end: number, containerTags?: Set<string>): TlvHeader[];
export declare function parseTlvRecursive(data: Uint8Array, start: number, end: number, containerTags?: Set<string>, depth?: number): TlvNode[];
export interface TopLevelRecord {
    index: number;
    total: number;
    node: TlvNode;
}
/** Yield `{index, total, node}` for each top-level TLV record's
 * fully-recursed node one at a time, transparently unwrapping a lone "F401"
 * wrapper and the F901 > 7017 > 7117 definitions chain (so each "7C15"
 * definition is its own record) - without ever materializing more than one
 * record subtree simultaneously. `total` (the record count) comes for free
 * from the same cheap header scan that drives the loop, so callers can
 * report "N of total" progress with no extra pass over the file. Each
 * yielded node is safe to discard (drop all references) once the caller is
 * done with it, before the next one is produced - that's what keeps peak
 * memory bounded by the size of the single largest record instead of the
 * whole file (real production files can have 100k+ separate definitions). */
export declare function iterTopLevelLazy(data: Uint8Array, start: number, end: number, containerTags?: Set<string>): Generator<TopLevelRecord>;
