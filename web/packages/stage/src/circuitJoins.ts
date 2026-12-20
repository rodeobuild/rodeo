// Where a ConnectCAD circuit leaves a device's socket, as plain data: the socket's tip and the way out, on the drawing
// (socketEnd, from the box, the side, the slot and the pitch, and the device's place and angle); the name a circuit's
// end is written with (endText: the device's name, and its socket's, or an adapter's host socket and its own joined by a
// dash); and the fingerprint of everything a circuit is drawn from (circuitDrawnFingerprint: the ends, the corners, the
// points, the breakout nodes, the circuits it hops with their runs, the pitch, and the writing of its record, rounded to
// a thousandth where the drawing is). The editor reads the devices and the circuits off the drawing and passes them in.
// stage.wasm, module 15, ops 1514 to 1516 (circuitJoins in rust/src/circuit_joins.rs); the ...Ts bodies run without it.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { slotEnd, type Box, type End, type Side } from "./ccadShapes.ts";

/** A device's place on the drawing, its angle and its pitch, and a socket's side and slot, for socketEnd. */
export interface SocketSpot {
  readonly box: Box;
  readonly side: Side;
  readonly slot: number;
  readonly pitch: number;
  readonly at: Pt;
  /** degrees */
  readonly angle: number;
}

/** An adapter's host, as a circuit's end names it: the host's tag and name, and its socket's name and tag. */
export interface DrawnHost {
  readonly tag: string;
  readonly name: string;
  readonly socketName: string;
  readonly socketTag: string;
}

/** A circuit's end as the fingerprint takes it: the tip and the way out on the drawing, the device and socket names and tags, and the host. */
export interface DrawnEnd {
  readonly tip: Pt;
  readonly out: Pt;
  readonly tag: string;
  readonly name: string;
  readonly socketName: string;
  readonly socketTag: string;
  readonly host: DrawnHost | null;
}

/** A circuit it hops, as the fingerprint takes it: its id, the radius, whether it bows down, and that circuit's run on the drawing (none when it has none). */
export interface DrawnHop {
  readonly id: string;
  readonly radius: number;
  readonly down: boolean;
  readonly run: readonly Pt[];
}

/** Everything a circuit is drawn from: its two ends (null where gone), its corners, points and breakout nodes, the circuits it hops, its pitch, and the five writings the fingerprint takes (number, cable, signal, type, display). */
export interface DrawnFacts {
  readonly source: DrawnEnd | null;
  readonly destination: DrawnEnd | null;
  readonly corners: readonly Pt[];
  readonly points: readonly Pt[];
  readonly nodes: readonly Pt[];
  readonly hops: readonly DrawnHop[];
  readonly pitch: number;
  readonly texts: readonly string[];
}

const turn = (p: Pt, deg: number): Pt => {
  const t = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) };
};

const flatPts = (ps: readonly Pt[]): number[] => ps.flatMap((p) => [p.x, p.y]);

/** The wire for socketEnd (module 15, op 1514): the box and the side as text, the slot and the pitch, the place flat, the angle. */
export const encodeSocketEnd = (s: SocketSpot) => ({ w: s.box.width, h: s.box.height, side: s.side, slot: s.slot, pitch: s.pitch, at: [s.at.x, s.at.y], angle: s.angle });

/** The tip and the way out of a socket's end, on the drawing (module 15, op 1514; socketEndTs runs without it). */
export function socketEnd(s: SocketSpot): End {
  const out = wasm.call(1514, encodeSocketEnd(s));
  if (out === NO_WASM) return socketEndTs(s);
  const f = out as number[];
  return { tip: { x: f[0]!, y: f[1]! }, out: { x: f[2]!, y: f[3]! } };
}

/** socketEnd's TypeScript body: slotEnd in the device's frame, then turned to the drawing and moved to its place. */
export function socketEndTs(s: SocketSpot): End {
  const e = slotEnd(s.box, s.side, s.slot, s.pitch);
  const q = turn(e.tip, s.angle);
  return { tip: { x: s.at.x + q.x, y: s.at.y + q.y }, out: turn(e.out, s.angle) };
}

/**
 * A circuit end's name: the device's name then " : " and the socket's name; an adapter's socket is named by its host's
 * socket and its own, joined by a dash, the empty names left out (module 15, op 1515; endTextTs runs without it).
 * `hostSocket` is null for a socket on its own device.
 */
export function endText(e: { readonly device: string; readonly socket: string; readonly hostSocket: string | null }): string {
  const out = wasm.call(1515, { device: e.device, socket: e.socket, hostSocket: e.hostSocket });
  if (out === NO_WASM) return endTextTs(e);
  return out as string;
}

/** endText's TypeScript body. */
export function endTextTs(e: { readonly device: string; readonly socket: string; readonly hostSocket: string | null }): string {
  const socket = e.hostSocket === null ? e.socket : [e.hostSocket, e.socket].filter(Boolean).join("-");
  return `${e.device} : ${socket}`;
}

/** The wire for circuitDrawnFingerprint (op 1516): the ends and hops as plain values, the points flat, down as a boolean. */
export const encodeDrawn = (f: DrawnFacts) => ({
  source: endWire(f.source),
  destination: endWire(f.destination),
  corners: flatPts(f.corners),
  points: flatPts(f.points),
  nodes: flatPts(f.nodes),
  hops: f.hops.map((h) => ({ id: h.id, radius: h.radius, down: h.down, run: flatPts(h.run) })),
  pitch: f.pitch,
  texts: [...f.texts],
});
const endWire = (e: DrawnEnd | null) =>
  e === null ? null : { tip: [e.tip.x, e.tip.y], out: [e.out.x, e.out.y], tag: e.tag, name: e.name, socketName: e.socketName, socketTag: e.socketTag, host: e.host === null ? null : { ...e.host } };

/** A fingerprint of a circuit's drawn facts: the FNV-1a hash of their JSON, in hex (module 15, op 1516). */
export function circuitDrawnFingerprint(f: DrawnFacts): string {
  const out = wasm.call(1516, encodeDrawn(f));
  if (out === NO_WASM) return circuitDrawnFingerprintTs(f);
  return out as string;
}

/** circuitDrawnFingerprint's TypeScript body: the same list as the editor always built, hashed as building's fingerprint hashes it. */
export function circuitDrawnFingerprintTs(f: DrawnFacts): string {
  const r = (v: number): number => Math.round(v * 1000) / 1000;
  const pts = (list: readonly Pt[]): number[] => list.flatMap((q) => [r(q.x), r(q.y)]);
  const end = (j: DrawnEnd | null) => (j ? [pts([j.tip, j.out]), j.tag, j.name, j.socketName, j.socketTag, j.host ? [j.host.tag, j.host.name, j.host.socketName, j.host.socketTag] : null] : null);
  const hopTargets = f.hops.map((h) => [h.id, h.radius, h.down, pts(h.run)]);
  const value = [end(f.source), end(f.destination), pts(f.corners), pts(f.points), ...(f.nodes.length ? [pts(f.nodes)] : []), ...(hopTargets.length ? [hopTargets] : []), f.pitch, [...f.texts]];
  return fnv1a(JSON.stringify(value));
}

/** building's fingerprint hash: FNV-1a over the UTF-16 units of the text, as unsigned hex. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}
