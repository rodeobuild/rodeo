// COPC (Cloud Optimized Point Cloud 1.0): a LAZ 1.4 file whose header holds a `copc` info record (centre,
// half size and point spacing of its octree, and where the root hierarchy is) and whose extended records
// hold the hierarchy: one 32-byte entry per octree node (its level and x, y, z key, its offset and byte
// size in the file, and its point count; a count of -1 points at a further page of entries). COPC files
// read as plain LAZ here, every point, so nothing is refused for being COPC; this only records the index.
// The layout is from the COPC 1.0 specification (copcio.github.io) as its records describe it.

import type { VlrRecord } from "./lasVlr.ts";

/** The COPC info record (user `copc`, record 1) and the hierarchy extended record (record 1000). */
const COPC_USER = "copc";
const INFO_RECORD = 1;
const HIERARCHY_RECORD = 1000;

/** What a COPC file's index says: the octree's centre, half size and point spacing, and its hierarchy's entries. */
export interface CopcInfo {
  center: [number, number, number];
  halfSize: number;
  spacing: number;
  /** the entries that name a node with points or without (a count of 0 or more) */
  nodes: number;
  /** the entries that point at a further page of the hierarchy (a count of -1) */
  pages: number;
  /** the deepest level of any node */
  maxLevel: number;
  /** the points the nodes hold, in all: the file's point count when every point is in a node */
  nodePoints: number;
}

/** The COPC index of a file's records, if it is a COPC file (its info record is present). */
export function copcInfo(records: VlrRecord[]): CopcInfo | undefined {
  const info = records.find((r) => r.user === COPC_USER && r.id === INFO_RECORD);
  if (!info || info.data.length < 40) return undefined;
  const dv = new DataView(info.data.buffer, info.data.byteOffset, info.data.byteLength);
  const out: CopcInfo = {
    center: [dv.getFloat64(0, true), dv.getFloat64(8, true), dv.getFloat64(16, true)],
    halfSize: dv.getFloat64(24, true),
    spacing: dv.getFloat64(32, true),
    nodes: 0,
    pages: 0,
    maxLevel: 0,
    nodePoints: 0,
  };
  const hierarchy = records.find((r) => r.user === COPC_USER && r.id === HIERARCHY_RECORD);
  if (hierarchy) {
    const h = new DataView(hierarchy.data.buffer, hierarchy.data.byteOffset, hierarchy.data.byteLength);
    for (let at = 0; at + 32 <= hierarchy.data.length; at += 32) {
      const level = h.getInt32(at, true);
      const points = h.getInt32(at + 28, true);
      if (points < 0) {
        out.pages++;
        continue;
      }
      out.nodes++;
      out.nodePoints += points;
      if (level > out.maxLevel) out.maxLevel = level;
    }
  }
  return out;
}
