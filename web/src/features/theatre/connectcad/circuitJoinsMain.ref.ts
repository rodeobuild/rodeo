// FROZEN REFERENCE, check-only: never imported by the app. It is the circuit ends and fingerprint that main (8a81afc33)
// kept in schematic.ts: endOf (slotEnd in the device's frame, turned and moved to the drawing), describe (the name a circuit's
// end is written with, from the device's and its socket's names, an adapter's host socket joined by a dash), and
// circuitDrawn's list, hashed with building's fingerprint. Devices and circuits are plain data here (what the editor reads off
// the drawing), so the check can run without a session. circuitJoins.check.ts compares the stage package (circuitJoins.ts)
// with it. The app's schematic.ts now calls the package; this copy stays as main had it.

import { slotEnd, type Box, type End, type Side } from "@rodeo.build/stage/ccadShapes";
import { fingerprint } from "@rodeo.build/building/adjacencyShapes";
import type { Pt } from "@rodeo.build/vwx";

/** a device as the schematic keeps it on the drawing (the fields endOf, endSocket and circuitDrawn read) */
export interface MainDevice {
  readonly tag: string;
  readonly name: string;
  readonly at: Pt;
  readonly angle: number;
  readonly pitch: number;
  readonly box: Box;
}
export interface MainSocket {
  readonly name: string;
  readonly tag: string;
  readonly side: Side;
  readonly slot: number;
}
/** a joined end: its device and socket, the end on the drawing, and the adapter's host when it is one */
export interface MainJoined {
  readonly device: MainDevice;
  readonly socket: MainSocket;
  readonly end: End;
  readonly host: { readonly device: MainDevice; readonly socket: MainSocket } | null;
}

/** main's turn (schematic.ts). */
const turn = (p: Pt, deg: number): Pt => {
  const t = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) };
};
/** main's toWorld (schematic.ts). */
const toWorld = (d: MainDevice, p: Pt): Pt => {
  const q = turn(p, d.angle);
  return { x: d.at.x + q.x, y: d.at.y + q.y };
};

/** main's endOf (schematic.ts): where a circuit leaves a device's socket, on the drawing. */
export function mainEndOf(d: MainDevice, socket: MainSocket): End {
  const e = slotEnd(d.box, socket.side, socket.slot, d.pitch);
  return { tip: toWorld(d, e.tip), out: turn(e.out, d.angle) };
}

const endDevice = (j: MainJoined): MainDevice => j.host?.device ?? j.device;
const endSocket = (j: MainJoined, tags = false): string => {
  const own = tags ? j.socket.tag || j.socket.name : j.socket.name;
  return j.host ? [tags ? j.host.socket.tag || j.host.socket.name : j.host.socket.name, own].filter(Boolean).join("-") : own;
};
/** main's describe (schematic.ts). */
export const mainDescribe = (j: MainJoined | null): string => (j ? `${endDevice(j).name} : ${endSocket(j)}` : "(not connected)");

/** A circuit as circuitDrawn reads it: its joined ends (null where gone), its corners, points and nodes in world coordinates, its hops with their runs, its pitch and its five writings. */
export interface MainDrawn {
  readonly source: MainJoined | null;
  readonly destination: MainJoined | null;
  readonly corners: readonly Pt[];
  readonly points: readonly Pt[];
  readonly nodes: readonly Pt[];
  readonly hops: readonly { readonly id: string; readonly radius: number; readonly down: boolean; readonly run: readonly Pt[] }[];
  readonly pitch: number;
  readonly texts: readonly string[];
}

/** main's circuitDrawn (schematic.ts): the fingerprint of the list it always built. */
export function mainCircuitDrawn(p: MainDrawn): string {
  const r = (v: number): number => Math.round(v * 1000) / 1000;
  const pts = (list: readonly Pt[]): number[] => list.flatMap((q) => [r(q.x), r(q.y)]);
  const end = (j: MainJoined | null) => (j ? [pts([j.end.tip, j.end.out]), j.device.tag, j.device.name, j.socket.name, j.socket.tag, j.host ? [j.host.device.tag, j.host.device.name, j.host.socket.name, j.host.socket.tag] : null] : null);
  const hopTargets = p.hops.map((h) => [h.id, h.radius, h.down, pts(h.run)]);
  return fingerprint([end(p.source), end(p.destination), pts(p.corners), pts(p.points), ...(p.nodes.length ? [pts(p.nodes)] : []), ...(hopTargets.length ? [hopTargets] : []), p.pitch, [...p.texts]]);
}
