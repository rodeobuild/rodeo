// The hit tests of ConnectCAD's schematic (connectcad/schematic.ts): the device and socket under a pointer, and the
// nearest socket an adapter dropped where it is goes on. Pure: the editor reads the devices from the drawing and hands
// these their numbers. The module (stage.wasm module 58, ops 5801 and 5802, rust/src/schematic_hits.rs) takes the
// numbers; the ...Ts functions are the bodies that run without it.

import { NO_WASM } from "@rodeo.build/format";
import { socketAt, type Box, type Side, type Socket } from "./ccadShapes.ts";
import { HeldList } from "./heldList.ts";
import { wasm } from "./wasm.ts";

/** A point, mm. */
export interface Pt2 {
  readonly x: number;
  readonly y: number;
}

/** A device in the drawing: its place and turn, its box, its pitch and its sockets. */
export interface HitDevice {
  readonly at: Pt2;
  readonly angle: number;
  readonly box: Box;
  readonly pitch: number;
  readonly sockets: readonly Socket[];
}

/** A socket an adapter may go on: where the adapter's near corner would sit on that side, the socket's tip, and whether it may take it. */
export interface SocketCandidate {
  readonly near: Pt2;
  readonly tip: Pt2;
  readonly ok: boolean;
}

const SIDE_CODE: Record<Side, number> = { L: 0, R: 1, T: 2, B: 3 };

/** deviceAt's hit: the index of the device under `p` (the last of the list first) and the index of its socket there (-1 for none), or null. */
export function deviceHit(devices: readonly HitDevice[], p: Pt2): { device: number; socket: number } | null {
  const devs = new Float64Array(7 * devices.length);
  let count = 0;
  devices.forEach((d, k) => {
    devs.set([d.at.x, d.at.y, d.angle, d.box.width, d.box.height, d.pitch, d.sockets.length], 7 * k);
    count += d.sockets.length;
  });
  const socks = new Float64Array(2 * count);
  let at = 0;
  for (const d of devices) {
    for (const s of d.sockets) {
      socks.set([SIDE_CODE[s.side] ?? 3, s.slot], at);
      at += 2;
    }
  }
  const got = wasm.call(5801, [devs, socks, Float64Array.of(p.x, p.y)]);
  if (got === NO_WASM) return deviceHitTs(devices, p);
  const f = got as Float64Array;
  return f[0] < 0 ? null : { device: f[0], socket: f[1] };
}

/** The devices as the module's held list: the counts, then each device's seven numbers, then each socket's two (deviceHit's packing). */
function deviceNumbers(devices: readonly HitDevice[]): Float64Array {
  let count = 0;
  for (const d of devices) count += d.sockets.length;
  const out = new Float64Array(2 + 7 * devices.length + 2 * count);
  out[0] = devices.length;
  out[1] = count;
  const socksAt = 2 + 7 * devices.length;
  let at = 0;
  devices.forEach((d, k) => {
    out.set([d.at.x, d.at.y, d.angle, d.box.width, d.box.height, d.pitch, d.sockets.length], 2 + 7 * k);
    for (const s of d.sockets) {
      out[socksAt + at] = SIDE_CODE[s.side] ?? 3;
      out[socksAt + at + 1] = s.slot;
      at += 2;
    }
  });
  return out;
}

/** The devices held in the module for deviceHitHeld: made only when the module first holds them. */
export function heldDevices(devices: readonly HitDevice[]): HeldList {
  return new HeldList(() => deviceNumbers(devices));
}

const HIT_IN = new Float64Array(3);
const HIT_OUT = new Float64Array(2);

/** deviceHit over held devices (heldDevices of `devices`): the point's query alone is sent. Falls back to the TypeScript body. */
export function deviceHitHeld(list: HeldList, devices: readonly HitDevice[], p: Pt2): { device: number; socket: number } | null {
  HIT_IN[1] = p.x;
  HIT_IN[2] = p.y;
  const n = list.askInto(5803, HIT_IN, HIT_OUT);
  if (n === NO_WASM) return deviceHitTs(devices, p);
  // the module answers each index plus one (0 for none)
  return HIT_OUT[0] === 0 ? null : { device: HIT_OUT[0] - 1, socket: HIT_OUT[1] - 1 };
}

export function deviceHitTs(devices: readonly HitDevice[], p: Pt2): { device: number; socket: number } | null {
  for (let i = devices.length - 1; i >= 0; i--) {
    const d = devices[i];
    const q = turn({ x: p.x - d.at.x, y: p.y - d.at.y }, -d.angle);
    const socket = socketAt(d.sockets, d.box, q, d.pitch);
    if (socket) return { device: i, socket: d.sockets.indexOf(socket) };
    if (q.x >= 0 && q.x <= d.box.width && q.y <= 0 && q.y >= -d.box.height) return { device: i, socket: -1 };
  }
  return null;
}

/** The index of the socket candidate an adapter goes on: the nearest within half a pitch of its near corner, the first when tied; -1 for none. */
// nearestSocket's fast lane: the pitch, then 5 numbers a candidate, in a kept array (no array made per candidate).
let nearIn = new Float64Array(1 + 5 * 64);

export function nearestSocket(pitch: number, candidates: readonly SocketCandidate[]): number {
  const len = 1 + 5 * candidates.length;
  if (nearIn.length < len) nearIn = new Float64Array(len);
  nearIn[0] = pitch;
  for (let k = 0; k < candidates.length; k++) {
    const c = candidates[k]!;
    const o = 1 + 5 * k;
    nearIn[o] = c.near.x;
    nearIn[o + 1] = c.near.y;
    nearIn[o + 2] = c.tip.x;
    nearIn[o + 3] = c.tip.y;
    nearIn[o + 4] = c.ok ? 1 : 0;
  }
  const got = wasm.fastNumber(5802, nearIn.subarray(0, len));
  if (got === NO_WASM) return nearestSocketTs(pitch, candidates);
  return got;
}

export function nearestSocketTs(pitch: number, candidates: readonly SocketCandidate[]): number {
  let best = -1;
  let bestGap = 0;
  candidates.forEach((c, k) => {
    if (!c.ok) return;
    const gap = Math.hypot(c.near.x - c.tip.x, c.near.y - c.tip.y);
    if (gap <= pitch / 2 && (best < 0 || gap < bestGap)) {
      best = k;
      bestGap = gap;
    }
  });
  return best;
}

/** turn in schematic.ts: a point turned by `deg` degrees about the origin. */
function turn(p: Pt2, deg: number): Pt2 {
  const t = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) };
}
